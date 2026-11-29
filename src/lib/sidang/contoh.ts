/**
 * Synthetic samples for the Demo Workspace (DATA DEMO). The competition, school and numbers are invented to show how the
 * rule-based evaluation reads a text; they are not a real competition guide or a real student's work.
 */
export type ContohKarya = { id: string; judul: string; ringkas: string; teks: string };

export const JUKNIS_DEMO = [
  "DATA DEMO · Lomba fiktif: LKTI Pelajar Hemat Energi 2026 (karya tulis ilmiah)",
  "Tema: energi terbarukan untuk lingkungan sekolah.",
  "Peserta: siswa SMA/SMK sederajat, perorangan atau tim maksimal 3 orang.",
  "Kriteria penilaian: Orisinalitas (25%), Metodologi (35%), Manfaat (25%), dan Penyajian (15%).",
  "Karya dinilai oleh 4 orang juri.",
].join("\n");

export const LOMBA_DEMO = "LKTI Pelajar Hemat Energi 2026 (lomba fiktif)";

export const CONTOH_KARYA: ContohKarya[] = [
  {
    id: "panel-surya-kantin",
    judul: "Panel surya mini untuk kantin sekolah",
    ringkas: "Draf dengan data pengukuran, sumber, dan keterbatasan.",
    teks: [
      "Latar Belakang",
      "Kantin SMA Contoh 1 memakai rata-rata 312 kWh listrik per bulan menurut tagihan PLN Januari sampai Maret 2026. Biaya ini dibayar dari iuran koperasi siswa, sehingga harga makanan ikut naik.",
      "Metode",
      "Kami mengukur pemakaian listrik tiap alat selama 14 hari dengan kWh meter digital, lalu membuat survei kepada 120 siswa tentang jam ramai kantin. Data survei menunjukkan 68 persen pembelian terjadi pukul 09.30 sampai 12.00, saat sinar matahari paling kuat.",
      "Hasil",
      "Panel surya 400 Wp yang dipasang di atap kantin menghasilkan rata-rata 1,5 kWh per hari selama uji 14 hari. Artinya panel ini menutup sekitar 14 persen kebutuhan listrik kantin karena pemakaian terbesar adalah lemari pendingin.",
      "Gagasan kami berbeda dari pemasangan panel biasa: panel hanya menyalakan lemari pendingin pada jam ramai, sehingga baterai yang dibutuhkan lebih kecil dan biaya modal turun menjadi Rp4,2 juta.",
      "Manfaatnya, koperasi menghemat sekitar Rp95.000 per bulan berdasarkan tarif listrik di tagihan, sehingga modal kembali dalam kira-kira 44 bulan.",
      "Keterbatasan",
      "Namun uji ini baru berlangsung 14 hari di musim kemarau, jadi hasil di musim hujan belum diketahui. Sampel survei juga hanya satu sekolah.",
      "Daftar Pustaka",
      "Kementerian ESDM. (2024). Statistik Ketenagalistrikan. Jakarta: Direktorat Jenderal Ketenagalistrikan.",
    ].join("\n"),
  },
  {
    id: "klaim-tanpa-bukti",
    judul: "Draf penuh klaim tanpa bukti",
    ringkas: "Kalimat meyakinkan, tetapi tanpa angka dan sumber.",
    teks: [
      "Energi surya adalah solusi terbaik untuk semua sekolah di Indonesia. Ide kami sangat inovatif dan pasti berhasil karena panel surya sekarang sudah murah banget.",
      "Dengan alat ini sekolah akan menghemat listrik secara drastis dan siswa jadi lebih peduli lingkungan. Manfaatnya luar biasa bagi masyarakat sekitar sekolah juga, karena semua orang pasti ikut merasakan udara yang lebih bersih.",
      "Cara kerjanya sederhana: panel dipasang di atap, lalu listriknya dipakai untuk lampu dan kipas kelas. Guru dan siswa juga bisa belajar langsung dari alat ini setiap hari tanpa perlu biaya tambahan apa pun.",
      "Kami yakin karya ini terbukti efektif dan revolusioner, sepertinya belum ada yang membuat seperti ini. Pokoknya alat ini bagus dan keren untuk masa depan sekolah kita semua.",
    ].join("\n"),
  },
];
