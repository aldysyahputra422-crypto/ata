# Penilaian risiko singkat: peluncuran Ata ke pengguna anak

Status: catatan kerja teknis, 23 November 2026. **Bukan pendapat hukum dan bukan pernyataan kepatuhan.**
Dokumen ini tidak mengutip atau menafsirkan isi pasal peraturan mana pun. Setiap butir di bagian 3 adalah
pertanyaan yang harus dijawab oleh penasihat hukum sebelum Ata dibuka untuk pengguna di bawah 18 tahun.

## 1. Yang dilakukan mekanisme sekarang (FR-AUTH-07)

- Usia dihitung dari tanggal lahir yang diisi pengguna sendiri. Tidak ada pemeriksaan dokumen.
- Akun di bawah 18 tahun berstatus menunggu sampai ada persetujuan wali: tidak bisa menyelesaikan onboarding,
  semua izin data AI mati, dan `canProcessAi` menolak setiap kategori. Ini ditegakkan di database.
- Persetujuan diberikan lewat tautan sekali pakai ke alamat email yang diisi pelajar sebagai email wali. Wali
  mengetik namanya dan menyatakan dirinya orang tua/wali. Yang tersimpan: status, waktu, versi dokumen, cakupan,
  metode, nama pemberi pernyataan, pernyataannya, hash alamat email.
- Wali dan pelajar bisa mencabut. Wali yang menolak bisa meminta akun anak dihapus.

## 2. Batas yang diketahui

| Batas | Akibat |
|---|---|
| Tanggal lahir adalah pernyataan sendiri | Anak bisa mengisi tanggal dewasa saat mendaftar dan tidak pernah masuk alur persetujuan |
| Verifikasi email hanya membuktikan akses ke kotak masuk | Tidak membuktikan identitas pemilik kotak masuk, bahwa ia orang dewasa, atau hubungan hukumnya dengan anak. Pelajar bisa memakai alamat email kedua miliknya |
| Pengiriman email belum dikonfigurasi | Di lingkungan sekarang tidak ada persetujuan yang bisa diberikan; akun anak tidak bisa memakai Ata |
| Teks persetujuan belum ditinjau | Versi `2026-11-wali-1` ditulis tim pengembang, bukan teks hukum final |
| Permintaan penghapusan hanya dicatat | Sejak migrasi 0010 tidak ada fungsi atau jadwal yang menghapus akun atas permintaan wali/siswa; tim Ata harus menindaklanjuti manual dan belum ada alat operator atau pemberitahuan email |
| Koreksi tanggal lahir di luar batas butuh operator | Belum ada peran operator, prosedur, atau bukti yang ditetapkan |
| Tidak ada batas usia minimum | Tanggal lahir diterima sampai lima tahun ke belakang; tidak ada aturan berbeda untuk anak yang lebih muda |
| Pembatasan fitur hanya pada pemrosesan AI | Fitur non-AI (daftar lomba, tugas, progres berbasis aturan) tidak dibedakan menurut usia setelah persetujuan ada |

Kesimpulan teknis: mekanisme ini layak untuk **demo terbatas** dengan pengguna yang dikenal. Ia tidak dirancang
sebagai bukti persetujuan orang tua yang kuat.

## 3. Yang butuh validasi hukum sebelum peluncuran

Peraturan yang oleh Product Owner diminta dievaluasi: **UU Pelindungan Data Pribadi (UU PDP)**,
**PP 17/2025**, dan **Permen Komdigi 9/2026**. Tim pengembang belum menilai isi ketiganya dan tidak mengklaim
Ata memenuhi salah satunya. Pertanyaan untuk penasihat hukum:

1. Apakah batas 18 tahun dan cara menghitungnya (tanggal lahir, zona waktu akun) sesuai dengan definisi anak yang berlaku?
2. Apakah ada batas usia minimum atau kelompok usia yang memerlukan perlakuan berbeda, dan fitur apa yang harus dibatasi per kelompok?
3. Apakah persetujuan lewat tautan email dengan pernyataan sendiri cukup sebagai persetujuan orang tua/wali, atau diperlukan verifikasi identitas dan hubungan yang lebih kuat? Metode apa yang diterima?
4. Apakah verifikasi usia berbasis pernyataan sendiri cukup, atau diperlukan mekanisme verifikasi usia lain?
5. Apa isi wajib teks persetujuan dan pemberitahuan privasi untuk anak dan wali, dan dalam bentuk apa?
6. Berapa lama bukti persetujuan dan log audit boleh atau wajib disimpan, termasuk setelah akun dihapus?
7. Apakah prosedur penolakan dan penghapusan (siapa yang boleh meminta, apa yang dihapus, masa tunggu dan pembatalan, tenggat menindaklanjuti permintaan) sesuai? Saat ini permintaan hanya dicatat dan belum ada tenggat.
8. Apakah pemrosesan data anak oleh penyedia model AI pihak ketiga (termasuk kunci milik pengguna dan transfer ke luar negeri) diperbolehkan, dan dengan syarat apa?
9. Apakah diperlukan penilaian dampak pelindungan data sebelum peluncuran, dan siapa penanggung jawabnya?
10. Apakah fitur lain (pengingat, radar lomba, ajakan mentor, pelacakan progres) memerlukan pembatasan atau pengaturan bawaan khusus untuk anak?

## 4. Syarat teknis minimum sebelum peluncuran ke anak (usulan)

- Jawaban tertulis atas bagian 3 dan teks persetujuan final dengan versi baru.
- Penyedia email dengan domain pengirim terverifikasi; uji pengiriman nyata.
- Mekanisme penghapusan yang disetujui PO (masa tunggu, pembatalan, audit, uji end-to-end), alat operator untuk permintaan yang tercatat, dan pemberitahuan sebelum penghapusan.
- Peran operator dengan prosedur dan jejak audit untuk koreksi tanggal lahir dan permintaan wali di luar tautan.
- Keputusan batas usia minimum dan pembatasan fitur per kelompok usia.

## 5. Audit alur wali dan risk register (29 November 2026)

Audit atas kode setelah migrasi 0010. Tidak ada butir di bawah yang merupakan klaim kepatuhan hukum; kecukupan hukum mekanisme ini belum dinilai.

### 5.1 Yang diperiksa

| Syarat | Keadaan di kode | Bukti uji |
|---|---|---|
| Wali menerima tautan lewat email | Hanya server (service role) yang membuat token dan mengirim tautan ke alamat wali; token tidak pernah dikembalikan ke sesi siswa. Tanpa penyedia email, tidak ada permintaan yang dibuka | `consent-http.test.ts` (mock), PGlite `guardian-consent.test.ts` |
| Halaman wali memakai token terpisah | `/wali/persetujuan` tidak memakai sesi akun; kredensialnya token di fragmen URL. Empat jenis token terpisah: jawab persetujuan, koreksi tanggal lahir, pencabutan, permintaan penghapusan | e2e `persetujuan-wali.spec.ts` |
| Pernyataan hubungan dan kapasitas | Wali mengetik nama lengkapnya dan mencentang pernyataan "saya orang tua/wali dari …"; tanpa keduanya server menjawab 422. Tersimpan: nama, pernyataan `parent_or_legal_guardian`, cara, waktu, versi dokumen, cakupan | PGlite `guardian-hardening.test.ts` (2) |
| Jejak audit memuat identitas email dan waktu | `audit_log` untuk jawaban wali memuat hash SHA-256 dan bentuk tersamar alamat tujuan, cara, pernyataan, dan waktu. Alamat utuh tidak disimpan | PGlite `guardian-hardening.test.ts` (2) |
| Siswa tidak bisa menyetujui dari sesinya | Akun tidak punya hak menjalankan fungsi konfirmasi; route wali menolak sesi akun yang menjadi subjek tautan (`403 self_confirmation`), database menolaknya juga (`p_actor_id`), dan percobaannya diaudit | PGlite + route `guardian-hardening.test.ts` (2), e2e |
| Token punya masa berlaku dan tidak bisa diputar ulang | Persetujuan dan koreksi: 72 jam, sekali pakai, hash saja. Pencabutan: sekali pakai. Penghapusan: 30 hari, satu permintaan berapa pun kali dipakai. Verifikasi baru membatalkan tautan koreksi lama | PGlite `guardian-hardening.test.ts` (1B, 3) |

### 5.2 Risk register

| # | Risiko | Keadaan | Tingkat (penilaian tim pengembang) | Mitigasi sekarang | Sisa risiko / tindak lanjut |
|---|---|---|---|---|---|
| R1 | **Siswa memilih sendiri alamat email wali.** Ia bisa mengisi kotak masuk kedua miliknya, keluar dari akun Ata, lalu menjawab tautannya sendiri | **Terbuka** | Tinggi untuk peluncuran ke anak; diterima hanya untuk demo terbatas | Alamat yang sama dengan email akun (termasuk alias `+tag` dan titik Gmail) ditolak; sesi akun sendiri ditolak; setiap jawaban diaudit dengan hash alamat; semua layar menyatakan tautan hanya membuktikan akses kotak masuk | Tidak tertutup tanpa verifikasi identitas/hubungan. Opsi di 5.3. Butuh keputusan PO dan penilaian hukum |
| R2 | Kepemilikan kotak masuk dianggap bukti hubungan orang tua/wali | Terbuka (batas rancangan) | Tinggi | Tidak ada klaim sebaliknya di UI, email, atau dokumen; pernyataan wali disimpan sebagai pernyataan, bukan verifikasi | Sama dengan R1 |
| R3 | Tanggal lahir adalah pernyataan sendiri; anak bisa mendaftar sebagai dewasa | Terbuka | Tinggi | Koreksi anak→dewasa butuh konfirmasi wali; koreksi dibatasi dan diaudit | Butuh keputusan verifikasi usia |
| R4 | Zona waktu atau form lama dipakai melewati gerbang usia | Tertutup di 0008/0010 | Rendah | Usia dihitung di database pada zona waktu yang akan tersimpan; perubahan zona waktu yang memajukan usia ditolak; permintaan basi ditolak (409) | Uji regresi ada; pantau saat aturan usia berubah |
| R5 | Tautan koreksi lama dipakai setelah wali berganti atau memverifikasi | Tertutup di 0010 | Rendah | Verifikasi membatalkan semua tautan koreksi aktif; pencabutan dan penolakan juga | — |
| R6 | Akun lain yang login di peramban yang sama menjawab tautan (mis. saudara) | Terbuka | Sedang | Hanya akun subjek tautan yang ditolak | Bagian dari R1 |
| R7 | Permintaan penghapusan tercatat tetapi tidak ditindaklanjuti | Terbuka | Sedang | Status terlihat oleh siswa dan wali; tidak ada tanggal yang dijanjikan | Butuh prosedur operator dan tenggat yang disetujui PO |
| R8 | Tautan penghapusan (30 hari) jatuh ke orang lain yang menguasai kotak masuk | Terbuka | Rendah–sedang | Hanya mencatat permintaan; tidak ada yang terhapus tanpa tinjauan manusia; siswa melihatnya; bisa dibatalkan | Ditinjau ulang bila penghapusan otomatis disetujui |
| R9 | Pengiriman email belum dikonfigurasi dan belum pernah diuji sungguhan | Terbuka | Sedang | API dan UI mengatakan "belum dikonfigurasi"; tidak ada yang dianggap terkirim | Uji pengiriman nyata sebelum dipakai |
| R10 | Kecukupan hukum (UU PDP, PP 17/2025, Permen Komdigi 9/2026) belum dinilai | Terbuka | Tinggi | Dokumen ini; tidak ada klaim kepatuhan | Penilaian oleh pihak yang berwenang sebelum peluncuran |

### 5.3 Opsi verifikasi tambahan (belum dipilih, belum dibangun)

Evaluasi singkat untuk keputusan PO; biaya dan kecukupan hukumnya belum dinilai.

| Opsi | Menutup R1/R2? | Catatan |
|---|---|---|
| Tetap email + pernyataan (sekarang) | Tidak | Cukup hanya untuk demo terbatas dengan pengguna yang dikenal |
| Kode sekali pakai ke nomor telepon wali (SMS/WhatsApp) sebagai faktor kedua | Sebagian | Siswa masih bisa memakai nomornya sendiri; butuh layanan berbayar (bertentangan dengan profil demo gratis) |
| Wali membuat akun sendiri dan menautkan anak | Sebagian | Memberi jejak yang lebih kuat dan jalur pencabutan yang jelas; tetap tidak membuktikan hubungan |
| Verifikasi identitas dewasa (dokumen/e-KYC) atau transaksi kecil kartu pembayaran | Sebagian besar untuk "orang dewasa", tidak untuk "hubungan" | Menambah pemrosesan data pribadi sensitif; butuh penyedia berbayar dan penilaian hukum tersendiri |
| Verifikasi lewat lembaga (sekolah/mentor Sobat Ambis mengonfirmasi wali) | Tergantung prosedur | Cocok dengan model mentor; butuh proses operasional dan peran operator |
| Tinjauan manual oleh tim Ata untuk setiap persetujuan | Sebagian | Tidak berskala; mungkin cukup untuk pilot kecil |

Usulan tim pengembang (bukan keputusan): sebelum dipakai luas oleh pengguna di bawah umur, minta penilaian hukum atas R1–R3 dan pilih setidaknya satu faktor tambahan; sampai itu ada, batasi ke demo dengan pengguna yang dikenal.
