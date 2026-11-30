# Ata: studi kasus portofolio

> Status dokumen: rilis portofolio (Track A), cabang `devin/1795960000-portfolio-rilis`.
> URL demo: https://ata-portfolio-nu.vercel.app · Semua data di demo adalah **data sintetis**.

## Ringkasan
Ata adalah asisten lomba (Personal Competition Agent) untuk pelajar SMA/SMK dan mahasiswa di Indonesia, dibuat oleh Sobat Ambis.
Ata membantu menyelesaikan rantai kerja lomba: menemukan lomba, memilih Slot, menjalankan peta jalan tugas, meminta bantuan kontekstual, berlatih di depan juri simulasi, lalu merevisi karya.

## Masalah
- Info lomba tersebar di poster media sosial; tenggat dan syarat mudah terlewat.
- Pelajar sering mengikuti banyak lomba sekaligus tanpa rencana kerja yang realistis.
- Bantuan AI umum tidak tahu konteks lomba, rubrik, atau tenggat pengguna, dan sering mengklaim lebih dari yang bisa ia lakukan.
- Pelajar di bawah 18 tahun butuh perlindungan data yang lebih ketat.

## Pengguna sasaran
Pelajar SMA/SMK/MA dan mahasiswa D3–S1 yang ikut lomba karya tulis, bisnis, poster, video, olimpiade, dan pidato/debat.

## Solusi
| Langkah | Layar | Isi |
|---|---|---|
| Hari ini | `/hari-ini` | Tugas hari ini, Slot aktif, XP dan streak |
| Temukan | `/lomba` | Radar lomba, Tersimpan, Detail, Slot (Gratis 1, Pro 3), Peta Jalan |
| Kerjakan | `/progres` | Status tugas, XP, level, streak |
| Latihan | `/sidang` | Sidang Juri: simulasi panel juri fiktif dan evaluasi karya berbasis rubrik (bukan AI) |
| Tanya | `/ata` | Tanya Ata: penyusun prompt kontekstual; AI sungguhan hanya dengan key milik pengguna (BYOK) |
| Profil | `/profil`, `/kenalan` | Onboarding, profil, izin data AI per kategori |

## Status fitur (jujur)
| Kategori | Fitur |
|---|---|
| **Berjalan di Demo Workspace** (teruji lewat URL publik 30 Nov 2026) | Hari Ini; Lomba: Radar, Tersimpan, Detail, Slot, Peta Jalan, tambah lomba manual, kata kunci pencarian siap pakai; katalog berlabel `AKTUAL · TERVERIFIKASI`, `AKTUAL · DARI LISTING`, `POSTER · BELUM DICEK`, atau `DATA DEMO` dengan tautan sumber dan tanggal cek; lomba lewat tenggat tampil "Ditutup"; Progres (centang tugas, XP, reset data demo); Profil demo di perangkat (nama, sekolah, jenjang, jurusan, minat, target, tujuan; bisa diedit, disimpan di browser, dipakai sapaan Hari Ini dan Progres, bisa dikembalikan ke contoh; tidak dikirim ke server); penyusun prompt Tanya Ata (salin); Sidang Juri (`/sidang`); navigasi HP dan desktop; tema terang/gelap; gerak dikurangi |
| **Ada di kode, belum terintegrasi di deployment mana pun** | Login Google, profil dan progres per akun, Slot per akun, izin data AI per kategori, persetujuan wali (FR-AUTH-07, migrasi 0008), sambungan provider AI BYOK terenkripsi (migrasi 0009). Migrasi 0008 dan 0009 belum diterapkan di `ata-dev`, jadi fitur ini baru teruji dengan database lokal dan API tiruan |
| **Butuh kredensial eksternal** | Login Google (Supabase + Google OAuth), email persetujuan wali (Resend + domain pengirim), jawaban AI sungguhan (API key milik pengguna) |
| **Belum ada di kode** | Pencarian lomba otomatis dengan key pencarian milik pengguna (Radar hanya menyusun kata kunci), membaca poster otomatis (OCR), Handoff Pack |
| **Track B** | Orkestrasi AI universal, Jury Intelligence berbasis AI, competition intelligence, portofolio karya terverifikasi, langganan |

Yang **tidak** ada di demo: akun, database, panggilan provider AI atau pencarian, email. Demo tidak menampilkannya sebagai aktif.

## Sidang Juri
- Simulasi berbasis aturan, bukan AI: tidak ada panggilan provider. Juri fiktif dan hasilnya bukan nilai resmi penyelenggara; keduanya tertulis di layar.
- Alur: juknis dan teks karya (atau contoh berlabel DATA DEMO), panel juri fiktif, tanya-jawab diketik dengan timer 90 detik dan pertanyaan lanjutan untuk jawaban lemah (bisa dilewati), lalu skor per kriteria berbobot.
- Bukti adalah kutipan persis dari teks karya. Klaim tanpa angka atau sumber dibatasi skornya, karya di bawah 300 kata maksimal 75, dan kriteria tanpa kutipan bukti maksimal 40.
- Hasil memuat kelemahan (lokasi, dampak, perbaikan, standar minimum) dan rekomendasi. Riwayat tersimpan di perangkat dan bisa dihapus lewat "Hapus data Sidang Juri".
- Bisa dibuka dari Tanya Ata atau dari "Latihan Sidang Juri" di Detail lomba (`/sidang?lomba=<id>` mengisi nama lombanya).

## Katalog lomba
- Tiap lomba katalog mencatat sumber publik yang dicek pada 29 November 2026: halaman penyelenggara, listing pihak ketiga, atau hanya poster.
- Hanya halaman penyelenggara yang boleh mengubah tenggat. Lomba tanpa tenggat pasti tidak diberi hitung mundur, dan tautan sumber hanya https.
- Katalog tidak diperbarui otomatis. Tenggat bisa berubah setelah tanggal cek, jadi pengguna diminta membuka sumbernya.

## Demo Workspace
- Berjalan tanpa login dan tanpa database (`DEMO_MODE=true`, tanpa variabel Supabase).
- Data sintetis berlabel "DATA DEMO" dan banner "Demo Workspace", disimpan di `localStorage` perangkat pengunjung saja, jadi tidak ada pengunjung yang bisa melihat data pengunjung lain.
- Reset: ikon pengaturan di Hari Ini, lalu **Reset data demo**.
- Tombol Google dinonaktifkan dengan alasan tertulis; registrasi akun (termasuk akun anak) tidak dibuka di URL portofolio.
- `/api/health` menjawab `{"ok":true,"mode":"demo","database":"none"}`.

## Arsitektur
```mermaid
flowchart LR
  U[Browser / PWA] -->|App Router, RSC| N[Next.js 15 di Vercel]
  N -->|"/api/v1/* (zod, cek Origin)"| A[Route handler]
  A -->|"sesi + RLS"| S[(Supabase Postgres + Auth)]
  A -->|"gerbang izin + wali per request"| G[can_process_ai]
  A -->|"BYOK, key terenkripsi AES-256-GCM"| P[Provider AI milik pengguna]
  U -->|Demo Workspace| L[(localStorage)]
```
Di deployment portofolio hanya jalur Browser → Next.js → localStorage yang aktif; Supabase dan provider AI tidak dikonfigurasi.

## Teknologi
Next.js 15.5 (App Router), React 19.1, TypeScript 5.9 strict, Zod 4, Supabase (Postgres, Auth, RLS), Vercel AI SDK (format OpenAI-compatible, Anthropic, Gemini), Vitest, PGlite (uji SQL), Playwright + axe (e2e dan aksesibilitas), CSS dari prototipe desain.

## Arsitektur AI
- **BYOK saja.** Tidak ada API key milik platform. Tanpa key, Tanya Ata menyusun prompt (konteks, tujuan, batasan) untuk disalin ke asisten pilihan pengguna dan menyatakan bahwa AI generatif tidak aktif.
- **Dengan key pengguna (butuh akun):** key dienkripsi amplop AES-256-GCM, terikat ke akun, sesi, provider, dan kedaluwarsa; tidak pernah dikembalikan ke klien atau di-log.
- **Gerbang data:** di setiap request dan setiap 2 detik saat jawaban mengalir, server memeriksa izin kategori data dan persetujuan wali di Postgres (satu RPC). Pencabutan menghentikan aliran.
- **Provider kustom:** alamat diperiksa terhadap jaringan internal di dalam proses penyambungan (anti DNS rebinding/SSRF).
- **Batas:** 30 permintaan per menit per akun, uji koneksi 5 kali per 10 menit, pertanyaan maksimal 12.000 karakter.

## Keputusan teknis
| Keputusan | Alasan |
|---|---|
| Layar dimigrasi dari prototipe dengan markup dan class yang sama | Prototipe adalah otoritas visual; mencegah drift desain |
| Aturan bisnis di database (trigger, fungsi, RLS) | Batas Slot, izin AI, dan persetujuan wali tidak bisa dilewati lewat API |
| Demo portofolio tanpa database | Pengunjung tidak butuh akun; tidak ada data pribadi yang bisa bocor |
| BYOK, tanpa key platform | Tidak ada biaya tersembunyi dan tidak ada klaim AI palsu |
| Uji dengan tanggal relatif | Uji tidak gagal karena kalender berjalan |

## Pengujian dan validasi
| Jenis | Hasil terakhir (lokal, HEAD cabang rilis setelah merge #32 dan #33, 29 November 2026) |
|---|---|
| Typecheck | Lulus |
| Lint | 0 galat, 25 peringatan |
| Unit + integrasi SQL (Vitest, PGlite) | 655/655 dalam 70 berkas |
| E2E (Playwright, HP + desktop, API tiruan, axe) | 325 lulus, 3 dilewati |
| Build `DEMO_MODE=true` tanpa variabel Supabase dan tanpa key AI | Lulus |
| Browser build demo (390 dan 1280 px, terang/gelap) | Sidang Juri, Lomba, `/api/health`: tanpa galat konsol atau HTTP 4xx/5xx |
| Migrasi 0008–0009 (di cabang ini) | Dry-run di salinan database terisolasi: terapkan, rollback, terapkan ulang identik |
| Verifikasi URL publik (Playwright, 30 Nov 2026) | 9 rute × 4 konfigurasi (390/1280 px, terang/gelap): 36/36 HTTP 200, 0 galat konsol, 0 request ke Supabase/provider AI/email/analitik; tombol Coba Demo Workspace masuk ke Hari Ini; Sidang Juri menampilkan form langkah 1 dan tombol Hapus data |

Belum diuji: provider AI sungguhan, email sungguhan, login Google di luar localhost.

## Keamanan
- Tidak ada rahasia di repo atau bundel klien (dipindai); rahasia hanya di variabel lingkungan.
- Input server divalidasi Zod; route API memeriksa header Origin; semua tabel ber-RLS.
- Teks poster/caption diperlakukan sebagai data, bukan instruksi (prompt injection).
- Risiko terbuka: verifikasi wali lewat email hanya membuktikan akses inbox, bukan identitas; kepatuhan UU PDP belum dinilai ahli hukum. Lihat `docs/RISIKO-PENGGUNA-ANAK.md`.
- Endpoint penyusun prompt tanpa akun tidak memanggil layanan berbayar; perlindungan beban mengandalkan batas ukuran body dan proteksi DDoS bawaan Vercel.

## Keterbatasan
- Data demo tersimpan di perangkat; perangkat lain memulai dari data demo baru.
- Katalog lomba adalah cuplikan yang dicek manual pada 29 November 2026, bukan feed langsung.
- Sidang Juri menilai teks dengan aturan; ia tidak memahami isi seperti juri manusia atau model AI.
- Tidak ada AI generatif di demo publik.
- `pnpm seed:reset` masih stub; reset demo dilakukan dari UI.
- Login Google dan persetujuan wali belum diuji di lingkungan online.

## Roadmap
1. Migrasi 0008–0011 di `ata-dev` (0010 dan 0011 masih di PR terbuka), lalu login Google dan email wali di staging.
2. Pencarian lomba dengan key pencarian milik pengguna.
3. Handoff Pack dan orkestrasi AI lintas provider.
4. Evaluasi Sidang Juri dengan AI milik pengguna, dengan kutipan bukti tervalidasi.
5. Portofolio karya terverifikasi.

## Peran pembuat
Aldy Syahputra (founder/product builder): menetapkan visi produk, PRD, aturan keamanan (BYOK, perlindungan anak), keputusan produk, dan desain prototipe; mengarahkan dan me-review implementasi yang dikerjakan bersama agen AI (Devin), termasuk keputusan merge.
