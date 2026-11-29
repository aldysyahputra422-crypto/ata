# Audit gerbang AI dan biaya pemeriksaan 2 detik (29 November 2026)

Lingkup: permintaan pemilik butir 4, 5, 5b, 6 untuk Tanya Ata. Semua angka dan uji di sini lokal: provider AI
tiruan, PGlite, dan Postgres 16 di docker. Tidak ada yang dijalankan di `ata-dev` atau proyek Supabase lain, dan
tidak ada panggilan ke provider AI sungguhan.

## 1. Endpoint yang diaudit

Semua route yang membaca `ai_credentials`, `ai_permissions`, atau memanggil gerbang:

| Endpoint | Yang dibaca / dilakukan |
|---|---|
| `POST /api/v1/connections` | uji key ke provider, simpan `ai_credentials` |
| `POST /api/v1/connections/models` | kirim key ke provider untuk daftar model |
| `GET /api/v1/connections` | metadata sambungan (provider, model, 4 karakter akhir key) |
| `DELETE /api/v1/connections` | hapus key |
| `GET /api/v1/tanya/status` | izin 8 kategori + metadata sambungan |
| `POST /api/v1/tanya/chat` | data akun + panggilan provider |
| `POST /api/v1/tanya/prompt` | data akun, tanpa provider (prompt untuk disalin) |
| `POST /api/v1/auth/logout` | hanya menghapus key |
| `GET/PATCH /api/v1/permissions` (milik FR-AUTH-07) | sakelar izin akun sendiri; menyalakan ditolak 403 untuk akun yang butuh persetujuan wali (`tests/backend/consent-http.test.ts`, `guardian-consent.test.ts`) |

### Temuan (sebelum perubahan di PR ini)

| # | Temuan | Severity | Perbaikan |
|---|---|---|---|
| A1 | `POST /connections/models` tidak memeriksa gerbang: anak tanpa persetujuan bisa mengirim key ke provider lewat server Ata | Sedang (keamanan) | Gerbang diperiksa sebelum key dikirim; 403 |
| A2 | `GET /connections` mengembalikan metadata sambungan tanpa memeriksa gerbang (`/tanya/status` sudah benar) | Rendah–sedang | Gerbang diperiksa dulu; `connection: null`, key dihapus |
| A3 | Di database, `ai_credential_put` tidak menolak akun yang butuh persetujuan wali; hanya route yang menolak, dan purge membersihkan belakangan | Sedang (pertahanan berlapis) | Migrasi 0011: trigger `before insert or update` (semua kolom) pada `ai_credentials` menolak baris baru maupun perubahan baris lama untuk akun itu |
| A4 | Izin kategori yang dimatikan setelah datanya dibaca tetapi sebelum dikirim ke provider baru tertangkap pada pemeriksaan 2 detik pertama | Rendah | Kategori diperiksa lagi tepat sebelum dikirim; 409 `permission_changed`, tidak ada panggilan provider |

### Matriks endpoint × keadaan akun

Keadaan: anak menunggu persetujuan (pending), wali menolak (declined), usia tidak diketahui (unknown). Tiap sel
adalah satu uji di `tests/backend/tanya-http.test.ts`, blok "AI endpoint audit: an account that needs guardian
consent", dijalankan dua kali: lewat gerbang satu panggilan (0011) dan lewat cadangan per kategori. Jadi
3 keadaan × 2 jalur × 8 baris = 48 uji, ditambah satu uji untuk pengguna belum masuk.

| Baris (nama uji) | pending | declined | unknown |
|---|---|---|---|
| cannot connect a key (POST /connections): 403, no provider call, nothing stored | ditolak | ditolak | ditolak |
| cannot send a key to a provider to list models (POST /connections/models): 403, no provider call | ditolak | ditolak | ditolak |
| cannot read a stored credential, metadata included (GET /connections), and the key is deleted | kosong | kosong | kosong |
| status shows no connection and no way to add one (GET /tanya/status), and the key is deleted | kosong | kosong | kosong |
| cannot use a provider (POST /tanya/chat): 403, the question is not sent, no account data is read, the key is deleted | ditolak | ditolak | ditolak |
| a prompt to copy (POST /tanya/prompt) carries no account or personal data, and reads none | boleh, tanpa data | boleh, tanpa data | boleh, tanpa data |
| can still remove a key (DELETE /connections), which reveals nothing | boleh | boleh | boleh |
| an answer that is streaming stops when the account enters this state, with permission_revoked | berhenti | berhenti | berhenti |

Jenis uji: integrasi dengan tiruan (route asli, Supabase dan provider ditiru). Keputusan SQL aslinya (0008 + 0009
+ 0011) diuji terpisah di PGlite, `tests/backend/tanya-gate.test.ts`: tiga keadaan itu ditolak untuk kedelapan
kategori, data tidak dibaca, dan `ai_credential_put` yang dipanggil langsung tidak menyimpan apa pun.

## 2. Biaya pemeriksaan gerbang tiap 2 detik

`k` = jumlah kategori yang dipakai jawaban. Tiap pemeriksaan juga menanyakan satu kategori untuk status wali.

### Jumlah panggilan per pemeriksaan

| | Sebelum (per kategori) | Sesudah (`can_process_ai_many`, 0011) |
|---|---|---|
| Permintaan keluar dari server aplikasi | 2 × (k + 1): `auth.getUser` + RPC untuk tiap kategori | 1 RPC |
| Evaluasi `ai_processing_gate` di database | k + 1 | k + 1 |
| Satu stream 60 detik (30 pemeriksaan), k = 3 | 240 permintaan | 30 permintaan |
| N stream paralel | N × (k + 1) permintaan per detik | N / 2 permintaan per detik |

Identitas tetap diperiksa: fungsi memakai `auth.uid()` dari JWT yang diverifikasi PostgREST dan
`account_session_active()`, dan jawaban untuk akun lain ditolak (uji "an answer for another account than the
request's is no answer"). Jumlah panggilan dibuktikan uji "cost of the gate" di `tests/backend/tanya-http.test.ts`.

### Waktu di database (tanpa jaringan)

Skrip: `scripts/bench-ai-gate/run.sh` (Postgres 16 docker, pgbench, 2.000 akun) dan
`scripts/bench-ai-gate/pglite.mjs`. Angka tergantung mesin; yang berarti adalah perbandingannya.

| Satu pemeriksaan | PGlite sebelum | PGlite sesudah | Postgres 16 sebelum | Postgres 16 sesudah |
|---|---|---|---|---|
| k = 1 | 0,59 ms | 0,41 ms | 39,0 ms | 39,8 ms |
| k = 3 | 1,08 ms | 0,52 ms | 76,8 ms | 76,3 ms |
| k = 8 | 1,75 ms | 0,78 ms | 174,0 ms | 156,9 ms |

| Beban (Postgres 16, k = 3) | Sebelum | Sesudah |
|---|---|---|
| Satu stream 60 detik (30 pemeriksaan) | ±2,3 detik waktu database | ±2,3 detik |
| Kapasitas, 16 koneksi | 91 pemeriksaan/detik | 100 pemeriksaan/detik |
| N = 50 stream selama 60 detik | 90 ms, keterlambatan rata-rata 0,4 ms (maks 135 ms) | 80 ms, 0,1 ms (maks 19 ms) |
| N = 200 stream selama 60 detik | 416 ms, keterlambatan rata-rata 265 ms (maks 1.299 ms) | 230 ms, 98 ms (maks 735 ms) |

Kesimpulan:
- Satu RPC memangkas perjalanan jaringan (8 → 1 untuk k = 3), tetapi **tidak** memangkas waktu database di
  Postgres. Hampir seluruh waktu itu (±19 ms per evaluasi gerbang) habis di `age_status` (migrasi 0008), yang
  memvalidasi zona waktu akun dengan membaca `pg_catalog.pg_timezone_names`; view itu membaca berkas zona waktu
  dari disk. PGlite tidak menunjukkannya (0,1–0,2 ms per evaluasi), jadi uji PGlite tidak mewakili biaya ini.
- Di mesin uji, sekitar 200 stream bersamaan sudah menjenuhkan database; di atas itu pemeriksaan 2 detik mulai
  terlambat, artinya pencabutan terasa lebih lambat dari 2 detik.
- Percobaan (tidak dikirim, `experiment-fast-timezone.sql`): bila `age_status` membaca nama zona dari tabel
  biasa, satu pemeriksaan k = 3 menjadi 1,4 ms, kapasitas 4.493 pemeriksaan/detik, dan 1.000 stream berjalan
  tanpa keterlambatan (rata-rata 0,1 ms). Ini perubahan pada SQL milik FR-AUTH-07 (0008), jadi **tidak
  diterapkan di sini** dan diserahkan ke koordinator sebagai rekomendasi.

### Alternatif yang dinilai

| Alternatif | Keputusan | Alasan |
|---|---|---|
| Satu RPC untuk kategori yang diperlukan (`can_process_ai_many(text[])`) | **Diterapkan** | Keputusan tetap dibuat `ai_processing_gate`; hasilnya dibuktikan sama dengan `can_process_ai` untuk 6 keadaan × 8 kategori; tanpa cache; jeda pencabutan tetap 2 detik; bila fungsi tidak ada, kembali ke jalur per kategori |
| Satu RPC untuk kedelapan kategori | Ditolak | Diukur: 147 ms, lebih lambat dari jalur lama untuk k ≤ 3 |
| Penanda versi konsen/izin (cek murah, gerbang penuh hanya bila versi berubah) | Tidak diterapkan | Status dewasa dan sesi berakhir berubah karena waktu, bukan karena tulisan, jadi penanda tidak menangkapnya; perlu kolom dan trigger di tabel milik FR-AUTH-07. Setelah perbaikan zona waktu, pemeriksaan penuh sudah ±1,4 ms |
| LISTEN/NOTIFY | Tidak diterapkan | Fungsi serverless tidak punya koneksi Postgres yang bertahan, pooler mode transaksi tidak mendukung LISTEN, dan notifikasi yang hilang berarti pencabutan terlewat (gagal-terbuka). Hanya layak sebagai tambahan di atas polling |
| Menyimpan keputusan di memori server antar pemeriksaan | Ditolak | Memperlambat pencabutan |

## 3. Slot dari katalog (butir 6)

- Reproduksi: Slot yang diambil dari katalog disimpan sebagai `competition_key` saja (`card` kosong).
  `src/lib/tanya/context.ts` memakai kunci itu sebagai nama dan menulis "Tenggat: belum tertulis" dan "Biaya:
  belum tertulis", padahal katalog punya datanya. Uji baru gagal sebelum perbaikan (label `Slot: essay-unesa-2026`).
- Severity: sedang, fungsional. Jawaban bisa menyatakan tenggat tidak diketahui untuk lomba yang tenggatnya
  tertulis. Bukan masalah keamanan atau privasi: tidak ada data yang bocor atau terkirim tanpa izin.
- Keputusan: diperbaiki di PR ini karena kecil (satu fungsi, `cardOf`): baris tanpa kartu mengambil fakta dari
  katalog yang sama dengan layar Lomba; kartu milik pengguna tetap menang; kunci yang tidak dikenal tetap tanpa fakta.
- Uji (unit): "gives a Slot taken from the catalogue its catalogue facts (name, organiser, deadline, fee), not
  just its key" di `tests/backend/tanya-lib.test.ts`.

## 4. Migrasi 0011 (belum diterapkan di mana pun)

`supabase/migrations/0011_ai_gate_snapshot.sql`: dua fungsi (`can_process_ai_many`,
`ai_credentials_require_access`) dan satu trigger pada `ai_credentials`. Tidak mengubah tabel, kolom, fungsi,
atau baris yang ada. Rollback: `supabase/rollback/0011_ai_gate_snapshot_down.sql` menghapus tepat tiga objek itu,
tidak ada data hilang; aplikasi lalu memakai jalur per kategori. Urutan: setelah 0008 dan 0009 (0010 milik sesi
lain; 0011 tidak bergantung padanya). Diuji di PGlite (`tests/backend/tanya-rollback.test.ts`, "0011 adds two
functions and one trigger on ai_credentials; its down script removes exactly those and loses no data").

## 5. Yang tidak diverifikasi

- Tidak ada pengukuran di Supabase (`ata-dev`); angka Postgres berasal dari docker lokal tanpa PostgREST, tanpa
  jaringan, tanpa pooler. Biaya `pg_timezone_names` di Supabase belum diukur.
- Uji route memakai tiruan Supabase; rantai HTTP → Postgres asli tidak diuji dalam satu uji.
- Tidak ada panggilan provider AI sungguhan.
