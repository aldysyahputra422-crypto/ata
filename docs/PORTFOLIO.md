# Ata: studi kasus portofolio

> Status dokumen: rilis portofolio (Track A), cabang `devin/1795960000-portfolio-rilis`.
> URL demo: _diisi setelah deploy Vercel pertama_ · Semua data di demo adalah **data sintetis**.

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
| Tanya | `/ata` | Tanya Ata: penyusun prompt kontekstual; AI sungguhan hanya dengan key milik pengguna (BYOK) |
| Profil | `/profil`, `/kenalan` | Onboarding, profil, izin data AI per kategori |

## Status fitur (jujur)
| Kategori | Fitur |
|---|---|
| **Aktif di Demo Workspace (teruji)** | Hari Ini, Lomba (Radar, Slot, Peta Jalan), Progres (centang tugas, XP, reset data demo), Profil tanpa akun, penyusun prompt Tanya Ata (salin), navigasi HP dan desktop, tema terang/gelap, gerak dikurangi |
| **Selesai di kode, butuh database akun** | Login Google, profil dan progres per akun, Slot per akun, izin data AI, persetujuan wali (FR-AUTH-07), sambungan provider BYOK terenkripsi |
| **Butuh kredensial eksternal** | Login Google (Supabase + Google OAuth), email persetujuan wali (Resend), jawaban AI sungguhan (API key milik pengguna) |
| **Dalam pengerjaan untuk rilis ini** | Sidang Juri di app, katalog lomba bertautan sumber |
| **Track B** | Orkestrasi AI universal, Jury Intelligence, competition intelligence, langganan |

Yang **tidak** ada di demo: akun, database, panggilan provider AI, email. Demo tidak menampilkannya sebagai aktif.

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
| Jenis | Hasil terakhir (lokal, cabang rilis) |
|---|---|
| Typecheck, lint | Lulus; lint 0 galat |
| Unit + integrasi SQL (Vitest, PGlite) | 630/630 |
| E2E (Playwright, HP + desktop, API tiruan, axe) | Lulus |
| Build tanpa Supabase, `DEMO_MODE=true` | Lulus |
| Browser 390 px dan 1280 px, 8 layar | Tanpa galat konsol atau HTTP 4xx/5xx |
| Migrasi 0008–0011 | Dry-run di salinan database terisolasi: terapkan, rollback, terapkan ulang identik |

Belum diuji: deployment Vercel, provider AI sungguhan, email sungguhan, login Google di luar localhost.

## Keamanan
- Tidak ada rahasia di repo atau bundel klien (dipindai); rahasia hanya di variabel lingkungan.
- Input server divalidasi Zod; route API memeriksa header Origin; semua tabel ber-RLS.
- Teks poster/caption diperlakukan sebagai data, bukan instruksi (prompt injection).
- Risiko terbuka: verifikasi wali lewat email hanya membuktikan akses inbox, bukan identitas; kepatuhan UU PDP belum dinilai ahli hukum. Lihat `docs/RISIKO-PENGGUNA-ANAK.md`.
- Endpoint penyusun prompt tanpa akun tidak memanggil layanan berbayar; perlindungan beban mengandalkan batas ukuran body dan proteksi DDoS bawaan Vercel.

## Keterbatasan
- Data demo tersimpan di perangkat; perangkat lain memulai dari data demo baru.
- Tidak ada AI generatif di demo publik.
- `pnpm seed:reset` masih stub; reset demo dilakukan dari UI.
- Login Google dan persetujuan wali belum diuji di lingkungan online.

## Roadmap
1. Sidang Juri di app (rubrik, bobot, skor berbasis bukti, berlabel simulasi).
2. Katalog lomba dengan tautan sumber terverifikasi.
3. Migrasi 0008–0011 di `ata-dev`, lalu login Google dan email wali di staging.
4. Handoff Pack dan orkestrasi AI lintas provider.
5. Portofolio karya terverifikasi.

## Peran pembuat
Aldy Syahputra (founder/product builder): menetapkan visi produk, PRD, aturan keamanan (BYOK, perlindungan anak), keputusan produk, dan desain prototipe; mengarahkan dan me-review implementasi yang dikerjakan bersama agen AI (Devin), termasuk keputusan merge.
