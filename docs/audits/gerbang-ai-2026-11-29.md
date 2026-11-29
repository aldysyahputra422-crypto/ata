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
| A5 | Kategori yang hanya dipakai giliran sebelumnya (riwayat) tidak diperiksa ulang tepat sebelum dikirim; pencabutan di sela itu tetap mengirim riwayat (temuan Devin Review) | Sedang | Pemeriksaan pra-kirim kini mencakup kategori riwayat: 409 `permission_changed`, tanpa panggilan provider. Uji: "a category that only the earlier turns used, switched off while the prompt was prepared: the history is not sent" dan "stops a running answer when a category that only its earlier turns used is revoked, with permission_revoked" |
| A6 | Trigger 0011 membaca persetujuan tanpa kunci; key yang disisipkan bersamaan dengan pencabutan bisa lolos dari penghapusan (temuan Devin Review) | Sedang | Sisipan mengambil `for share nowait` pada baris `profiles` akun, baris yang sama yang dipegang `for update` oleh setiap jalur perubahan persetujuan/tanggal lahir (0008/0010). Uji dua koneksi: `scripts/bench-ai-gate/race.sh` |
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

Skrip: `scripts/bench-ai-gate/run.sh` (Postgres 16 docker, pgbench, 2.000 akun, 16 koneksi) dan
`scripts/bench-ai-gate/pglite.mjs`. Keduanya mengukur dua kali di mesin yang sama: tanpa migrasi 0010
(`age_status` membaca `pg_catalog.pg_timezone_names`) dan di atas tumpukan lengkap 0008 → 0011 (0010 membaca
nama zona dari tabel). "Per kategori" = jalur lama, "satu RPC" = `can_process_ai_many` (0011). Angka tergantung
mesin; yang berarti adalah perbandingannya. Diukur 29 Nov 2026 pada cabang yang memuat #29 (`7d5751d`).

| Satu pemeriksaan, PGlite | Tanpa 0010, per kategori | Tanpa 0010, satu RPC | Dengan 0010, per kategori | Dengan 0010, satu RPC |
|---|---|---|---|---|
| k = 1 | 0,58 ms | 0,40 ms | 0,42 ms | 0,28 ms |
| k = 3 | 0,98 ms | 0,52 ms | 0,71 ms | 0,31 ms |
| k = 8 | 1,77 ms | 0,77 ms | 1,18 ms | 0,39 ms |

| Satu pemeriksaan, Postgres 16 | Tanpa 0010, per kategori | Tanpa 0010, satu RPC | Dengan 0010, per kategori | Dengan 0010, satu RPC |
|---|---|---|---|---|
| k = 1 | 38,2 ms | 37,4 ms | 0,96 ms | 0,60 ms |
| k = 3 | 75,2 ms | 72,7 ms | 1,79 ms | 0,69 ms |
| k = 8 | 172,5 ms | 144,2 ms | 4,16 ms | 0,89 ms |

| Beban, Postgres 16, k = 3 | Tanpa 0010, per kategori | Tanpa 0010, satu RPC | Dengan 0010, per kategori | Dengan 0010, satu RPC |
|---|---|---|---|---|
| Satu stream 60 detik (30 pemeriksaan), waktu database total | ±2,3 detik | ±2,2 detik | ±0,05 detik | ±0,02 detik |
| Satu stream 60 detik, latensi per pemeriksaan (koneksi menganggur di antaranya) | 104 ms | 77 ms | 5,7 ms | 3,1 ms |
| Kapasitas | 97 pemeriksaan/detik | 101 | 2.407 | 7.462 |
| N = 50 stream, 60 detik: latensi, keterlambatan rata-rata (maks) | 80 ms, 0,1 ms (3 ms) | 79 ms, 0,2 ms (34 ms) | 3,9 ms, 0,1 ms (3 ms) | 1,9 ms, 0,1 ms (4 ms) |
| N = 200 stream | 414 ms, 265 ms (1.195 ms) | 504 ms, 359 ms (1.975 ms) | 2,9 ms, 0,1 ms (5 ms) | 1,7 ms, 0,1 ms (11 ms) |
| N = 1.000 stream | 24 detik, 24 detik (49 detik) | 24 detik, 24 detik (48 detik) | 2,2 ms, 0,1 ms (10 ms) | 1,0 ms, 0,1 ms (13 ms) |

"Keterlambatan" = seberapa telat sebuah pemeriksaan 2 detik mulai dibanding jadwalnya; itulah tambahan jeda
pencabutan di atas 2 detik.

Kesimpulan:
- **Tanpa 0010**, satu RPC memangkas perjalanan jaringan (8 → 1 untuk k = 3) tetapi tidak memangkas waktu
  database: ±19 ms per evaluasi gerbang habis di `age_status` yang membaca `pg_catalog.pg_timezone_names` (view
  itu membaca berkas zona waktu dari disk). Database jenuh di sekitar 100 pemeriksaan/detik, yaitu ±200 stream;
  pada N = 200 kedua jalur sudah di titik jenuh dan angkanya tidak stabil antar-run (run pertama: 416 ms lawan
  230 ms; run ini: 414 ms lawan 504 ms), dan pada N = 1.000 pencabutan terlambat puluhan detik.
- **Dengan 0010** (rekomendasi audit ini, diterapkan sesi FR-AUTH-07), satu pemeriksaan k = 3 turun dari ±73 ms
  ke 0,7 ms, kapasitas dari ±100 ke ±7.400 pemeriksaan/detik, dan 1.000 stream bersamaan berjalan dengan
  keterlambatan rata-rata 0,1 ms (maks 13 ms). Jeda pencabutan tetap 2 detik pada beban itu.
- Dengan 0010 terpasang, satu RPC kini juga memangkas waktu database: 2,6× lebih cepat untuk k = 3 dan kapasitas
  3,1× (7.462 lawan 2.407 pemeriksaan/detik), di samping 8 → 1 perjalanan jaringan.
- PGlite tidak menunjukkan biaya `pg_timezone_names` (0,1–0,2 ms per evaluasi), jadi uji PGlite tidak mewakili
  biaya ini; 0010 tetap terukur di sana (k = 3: 0,52 → 0,31 ms).
- Jeda pemeriksaan 2 detik, ketiadaan cache, dan sumber keputusan (`ai_processing_gate`) tidak diubah.

### Alternatif yang dinilai

| Alternatif | Keputusan | Alasan |
|---|---|---|
| Satu RPC untuk kategori yang diperlukan (`can_process_ai_many(text[])`) | **Diterapkan** | Keputusan tetap dibuat `ai_processing_gate`; hasilnya dibuktikan sama dengan `can_process_ai` untuk 6 keadaan × 8 kategori; tanpa cache; jeda pencabutan tetap 2 detik; bila fungsi tidak ada, kembali ke jalur per kategori |
| Satu RPC untuk kedelapan kategori | Ditolak | Diukur tanpa 0010: 144–147 ms, lebih lambat dari jalur lama untuk k ≤ 3. Dengan 0010: 0,89 ms lawan 0,69 ms untuk k = 3; tetap tidak perlu menanyakan kategori yang tidak dipakai |
| Penanda versi konsen/izin (cek murah, gerbang penuh hanya bila versi berubah) | Tidak diterapkan | Status dewasa dan sesi berakhir berubah karena waktu, bukan karena tulisan, jadi penanda tidak menangkapnya; perlu kolom dan trigger di tabel milik FR-AUTH-07. Dengan 0010 terpasang, pemeriksaan penuh sudah ±0,7 ms |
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

### Urutan kunci (trigger `ai_credentials_require_access`)

- Jalur perubahan persetujuan atau tanggal lahir (0008/0010): `profiles` `for update` → ubah `guardian_consents`
  → trigger 0009 menghapus baris `ai_credentials` akun itu.
- Jalur simpan key (`ai_credential_put`): hapus baris sesi sendiri di `ai_credentials` → sisip → trigger 0011
  mengambil `profiles` `for share nowait` → tanya gerbang.
- Urutannya berlawanan (`profiles` → `ai_credentials` lawan `ai_credentials` → `profiles`), jadi trigger **tidak
  pernah menunggu**: bila baris profil sedang dipegang, sisipan gagal seketika (`55P03`) dan key tidak tersimpan;
  route membalas 503 dan pengguna mencoba lagi. Tanpa menunggu, tidak ada deadlock.
- Bila sisipan lebih dulu, perubahan persetujuan menunggu sisipan selesai lalu menghapus key itu. Bila perubahan
  lebih dulu, sisipan gagal atau (setelah perubahan selesai) ditolak gerbang.
- `update` baris yang ada tidak mengambil kunci: barisnya sudah terlihat oleh jalur perubahan, yang menghapusnya.
- Uji dua koneksi di Postgres 16 docker (`scripts/bench-ai-gate/race.sh`, bukan bagian `pnpm test` karena PGlite
  hanya satu koneksi): tujuh pemeriksaan lulus, termasuk kontrol dengan trigger lama yang menyisakan 1 key.

## 5. Yang tidak diverifikasi

- Tidak ada pengukuran di Supabase (`ata-dev`); angka Postgres berasal dari docker lokal tanpa PostgREST, tanpa
  jaringan, tanpa pooler. Biaya `pg_timezone_names` di Supabase belum diukur.
- Uji dua koneksi (`race.sh`) dijalankan manual di docker lokal, tidak di CI. Sisipan key yang gagal karena profil
  sedang disimpan (bukan karena persetujuan) juga dibalas 503; seberapa sering itu terjadi belum diukur.
- Uji route memakai tiruan Supabase; rantai HTTP → Postgres asli tidak diuji dalam satu uji.
- Tidak ada panggilan provider AI sungguhan.
