# Migrasi 0010: penguatan persetujuan wali (FR-AUTH-07)

Berkas: `supabase/migrations/0010_guardian_hardening.sql`. Rollback: `supabase/rollback/0010_guardian_hardening_down.sql`.

**Status: berkas lokal. Belum diterapkan di `ata-dev` atau proyek Supabase mana pun.** Diuji hanya di PGlite. Menerapkannya butuh persetujuan PO, setelah 0008 dan 0009.

## Ringkasan isi

| Bagian | Isi |
|---|---|
| Kolom baru | `guardian_consents.deletion_token_hash`, `deletion_token_expires_at` (tautan penghapusan milik wali yang menolak). Nama tabel dan kolom `status` tidak berubah (trigger 0009 tetap berlaku) |
| Tabel baru | `account_deletion_requests` (peminta `guardian`/`student`, status `recorded`/`cancelled`, waktu, pembatal). RLS aktif, pemilik hanya bisa membaca barisnya; tidak ada peran yang menulis langsung |
| `update_profile` | Menerima `if_updated_at`. Tanggal lahir tidak berubah tanpa penanda (`version_required`); penanda yang tidak sama dengan `profiles.updated_at` ditolak (`stale`) dan diaudit. Aturan usia dan zona waktu 0008 tidak berubah |
| `confirm_guardian_consent` | Tanda tangan baru (tambahan `p_deletion_token_hash`, `p_actor_id`). Verifikasi membatalkan semua koreksi tanggal lahir yang masih menunggu; sesi akun subjek ditolak (`self_confirmation`); penolakan menyimpan hash tautan penghapusan; permintaan hapus dicatat di tabel baru tanpa tanggal; audit memuat hash dan bentuk tersamar email |
| `confirm_birth_date_correction` | Tanda tangan baru (tambahan `p_actor_id`); sesi akun subjek ditolak; audit memuat hash dan bentuk tersamar email |
| `guardian_consent_lookup` | Mengenali tautan penghapusan (`kind: deletion`) dan mengembalikan `user_id` untuk server (tidak pernah dikirim ke klien) |
| `guardian_consent_status` | `deletion_requests` (daftar permintaan terbuka) menggantikan `deletion_due_at` |
| `create_guardian_consent_request` | Aturan "hanya wali yang meminta hapus yang bisa diminta lagi" membaca tabel baru |
| `export_account_data` | Memuat `account_deletion_requests`; hash tautan penghapusan tidak ikut |
| Fungsi baru | `record_account_deletion_request` (internal), `guardian_account_deletion` (service role, dengan token), `request_account_deletion` dan `cancel_account_deletion_request` (akun sendiri) |
| `age_status` + tabel `timezone_names` | `age_status` (0008) membaca `pg_catalog.pg_timezone_names` pada setiap panggilan. 0010 menyalin nama zona sekali ke `timezone_names` (RLS aktif dengan kebijakan `timezone_names_no_access` yang menolak semua, tanpa hak untuk peran mana pun) dan `age_status` memeriksa tabel itu dulu. Nama yang tidak ada di tabel masih dicek ke katalog; yang bukan nama zona tetap jatuh ke `Asia/Jakarta`. Tanda tangan dan hak akses fungsi tidak berubah |
| Fungsi dihapus | `purge_guardian_requested_deletions()`: tidak ada lagi kode yang menghapus akun atas permintaan wali |

## Dampak pada data yang sudah ada

- Tidak ada baris pengguna yang dihapus atau diubah. Diuji: jumlah baris `auth.users`, `profiles`, `guardian_consents`, `audit_log` sama sebelum dan sesudah.
- Permintaan hapus yang dicatat 0008 di baris persetujuan (`deletion_requested_at`) disalin ke `account_deletion_requests` dengan statusnya (terbuka → `recorded`, dibatalkan → `cancelled`). Kolom lama dibiarkan (tidak dipakai lagi) agar rollback tidak kehilangan data. Tanggal `deletion_due_at` lama tidak dipakai atau ditampilkan lagi.
- Karena 0008 belum pernah diterapkan di `ata-dev`, di sana tidak ada baris yang terkena langkah penyalinan.
- Perilaku yang berubah untuk klien: mengubah tanggal lahir tanpa `if_updated_at` ditolak; tautan koreksi yang masih menunggu batal saat wali memverifikasi persetujuan.

## Biaya `age_status`: sebelum dan sesudah

`node scripts/ukur-age-status.mjs <kontainer>` (lokal saja), ms per panggilan, 300 panggilan per baris, diukur 29 Nov 2026:

| Zona yang dikirim | PGlite 0008 | PGlite 0010 | Postgres 17.12 docker 0008 | Postgres 17.12 docker 0010 |
|---|---|---|---|---|
| Sah (`Asia/Jakarta`) | 14,70 | 0,05 | 9,65 | 0,02 |
| Sah (`Pacific/Kiritimati`) | 14,83 | 0,04 | 9,64 | 0,02 |
| Bukan nama zona (`Mars/Phobos`) | 14,68 | 14,88 | 9,80 | 9,80 |
| `null` | 0,08 | 0,02 | 9,63 | 0,01 |

Nama yang bukan zona tetap semahal dulu karena masih dicek ke katalog; `update_profile` (0007) menolak nama seperti itu sebelum tersimpan, jadi jalur ini tidak ditempuh akun biasa. Yang diukur adalah fungsi `age_status` sendiri, bukan gerbang AI secara utuh, dan bukan `ata-dev`.

Kesamaan hasil diuji di `tests/backend/guardian-hardening.test.ts` ("0010 age_status: same answers as 0008…"): definisi 0008 dan 0010 dibandingkan untuk 12 zona pada saat-saat di sekitar ulang tahun ke-18, 29 Februari, pergantian tahun (akun tahun-saja), dan 11 nilai yang bukan nama zona.

## Rollback

`supabase/rollback/0010_guardian_hardening_down.sql` (dijalankan manual, satu transaksi):

- mengembalikan delapan fungsi persis seperti ditinggalkan 0008/0009 (termasuk fungsi purge 0008, yang tetap tidak dijadwalkan apa pun);
- menghapus fungsi baru, tabel `account_deletion_requests`, dan dua kolom baru;
- mengembalikan `age_status` versi 0008 dan menghapus tabel `timezone_names`.

Konsekuensi: permintaan penghapusan yang dicatat setelah 0010 hilang (yang berasal dari 0008 masih ada di kolom lama); tautan penghapusan wali berhenti berlaku; celah yang ditutup 0010 terbuka lagi. Aplikasi yang sudah memakai 0010 (route `consent/deletion`, parameter `p_actor_id`) harus diturunkan bersamaan.

Uji (`tests/backend/guardian-hardening.test.ts`, "0010 migration and rollback"): 0001–0009 → 0010 → down → bandingkan definisi semua fungsi (isi dan hak akses), tabel, kolom, constraint, indeks, policy, dan trigger dengan keadaan sebelum 0010: sama persis. Lalu 0010 diterapkan lagi di atasnya.

## Urutan

0008 → 0009 → 0010. 0010 mendefinisikan ulang fungsi 0008 dan `export_account_data` versi 0008; 0009 tidak mengubah fungsi-fungsi itu. Nomor 0011 dipakai alur kerja lain (`can_process_ai_many`, trigger `ai_credentials`); 0011 tidak mendefinisikan `age_status` maupun `timezone_names`, jadi tidak bentrok.
