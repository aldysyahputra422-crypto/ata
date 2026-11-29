/**
 * Sidang Juri work evaluation (blueprint 05-juri.md): a deterministic, rule-based simulation, no AI provider.
 * Every score is derived from the submitted text against a weighted rubric; every evidence item is a verbatim
 * sentence of that text, and claims without numbers or sources are capped (same idea as prototype sesi.js nilai()).
 * The submitted text is DATA: nothing in it is interpreted as an instruction.
 */

export type Kriteria = { nama: string; bobot: number };
export type Tingkat = "kritis" | "besar" | "sedang" | "kecil";
export type Kutipan = { teks: string; lokasi: string };
export type Sinyal = { angka: boolean; sumber: boolean; nalar: boolean; keterbatasan: boolean };
export type Kelemahan = {
  kriteria: string;
  lokasi: string;
  bukti: string | null;
  masalah: string;
  dampak: string;
  tingkat: Tingkat;
  perbaikan: string;
  standarMinimum: string;
};
export type HasilKriteria = {
  nama: string;
  bobot: number;
  jenis: "isi" | "penyajian";
  skor: number;
  batas: string | null;
  sinyal: Sinyal;
  bukti: Kutipan[];
  kelemahan: Kelemahan[];
  rekomendasi: string[];
};
export type Band = { id: "sangat-kuat" | "kuat" | "menjanjikan" | "lemah" | "belum-siap"; label: string };
export type Evaluasi = {
  kriteria: HasilKriteria[];
  skorKriteria: number;
  total: number;
  batasTotal: string | null;
  band: Band;
  kelemahan: Kelemahan[];
  rekomendasi: string[];
  statistik: { kata: number; paragraf: number; kalimat: number };
};

type Kalimat = { teks: string; paragraf: number; urut: number };

/* stems without a leading word boundary so Indonesian affixes still match (prototype sesi.js RE_SUMBER) */
const RE_SUMBER = /(data|sumber|survei|wawancara|responden|percobaan|uji\b|diuji|menguji|eksperimen|jurnal|referensi|\bBPS\b|laporan|observasi|amati|kuesioner|sampel|literatur|kutip|pustaka|tagihan|pengukuran|diukur|mengukur)/i;
const RE_NALAR = /\b(karena|sebab|sehingga|maka|oleh karena|akibatnya|artinya|berarti)\b/i;
const RE_BATAS = /\b(keterbatasan|kelemahan|risiko|namun|tetapi|meski|kekurangan|belum|kecuali)/i;
const RE_MENGAMBANG = /\b(mungkin|kayaknya|sepertinya|pokoknya|bagus|keren|banget|kira-kira|semacam|luar biasa)\b/gi;
const RE_KLAIM = /\b(terbukti|sangat efektif|efektif|signifikan|terbaik|pertama di|satu-satunya|pasti|selalu|semua orang|revolusioner|sempurna|drastis|berhasil)\b/i;
/* numbers that are measurements, not list markers ("1.", "2)") or the year of a title */
const RE_ANGKA = /\d/;
const RE_JUDUL = /^(judul|pendahuluan|latar belakang|rumusan masalah|tujuan|metode|metodologi|hasil|pembahasan|kesimpulan|saran|daftar pustaka|referensi|abstrak|ringkasan|lampiran)\b/i;
// a "Daftar Pustaka"/"Referensi" heading counts only with entries (at least three words) before the next heading
const RE_PUSTAKA = /^(daftar pustaka|referensi)\b\s*:?/i;
const adaPustaka = (kalimat: Kalimat[]) => {
  const i = kalimat.findIndex((x) => RE_PUSTAKA.test(x.teks));
  if (i < 0) return false;
  let kata = hitungKata(kalimat[i].teks.replace(RE_PUSTAKA, ""));
  for (const x of kalimat.slice(i + 1)) {
    if (judulBagian(x.teks)) break;
    kata += hitungKata(x.teks);
  }
  return kata >= 3;
};
const judulBagian = (t: string) => {
  const u = t.trim().replace(/:$/, "");
  return RE_JUDUL.test(u) && !/[.!?:;,\d]/.test(u) && u.split(/\s+/).length <= 10;
};

const LEKSIKON: [RegExp, string[]][] = [
  [/metod|penelitian|ilmiah|analisis|riset/i, ["metode", "survei", "sampel", "responden", "wawancara", "observasi", "uji", "eksperimen", "data", "analisis", "kuesioner", "prosedur", "langkah", "diukur", "mengukur", "pengukuran"]],
  [/orisinal|inovasi|kebaruan|kreativ|ide/i, ["berbeda", "inovasi", "inovatif", "belum pernah", "dibanding", "pembanding", "unik", "modifikasi", "gagasan", "pertama", "selama ini"]],
  [/manfaat|dampak|solusi|kontribusi/i, ["manfaat", "dampak", "membantu", "mengurangi", "meningkatkan", "menghemat", "hemat", "sasaran", "pengguna", "masyarakat", "sekolah", "biaya"]],
  [/kelayakan|bisnis|keuangan|pasar|usaha/i, ["biaya", "harga", "modal", "untung", "rupiah", "rp", "pasar", "pelanggan", "penjualan", "pendapatan"]],
  [/tema|kesesuaian|relevansi/i, ["tema", "sesuai", "relevan"]],
  [/isi|kualitas|substansi|argumen|pembahasan/i, []],
];
const PENYAJIAN = /penyajian|presentasi|sistematika|bahasa|tulisan|tata tulis/i;
const STOP = new Set(["dengan", "untuk", "yang", "dalam", "pada", "adalah", "kriteria", "penilaian", "lomba", "tingkat", "peserta", "karya", "tahun", "hadiah", "nasional", "pelajar", "demo", "fiktif"]);

export const RUBRIK_KARYA = [
  "Skor tiap kriteria 0 sampai 100, hanya dari kalimat karyamu yang membahas kriteria itu.",
  "Dasar 20; +20 ada angka atau ukuran; +20 ada sumber, metode, atau cara memperoleh data; +15 ada penalaran (karena, sehingga, maka); +15 mengakui keterbatasan atau risiko; +10 cakupan (beberapa kalimat membahasnya).",
  "Batas: tanpa angka dan tanpa sumber maksimal 40; ada angka tapi tanpa sumber, atau sumber tanpa angka, maksimal 60.",
  "Pengurang: tiap klaim besar tanpa angka atau sumber di kalimat yang sama −5 (maks −15); dua kata mengambang atau lebih −10.",
  "Penyajian dinilai dari struktur: paragraf, judul bagian, panjang kalimat, daftar pustaka; di bawah 300 kata maksimal 75.",
  "Kriteria tanpa satu pun kutipan bukti dari karyamu maksimal 40.",
  "Skor akhir = rata-rata berbobot. Seluruh karya tanpa satu pun sumber maksimal 59; di bawah 300 kata maksimal 75; di bawah 80 kata maksimal 40.",
];

export const BAND: { min: number; band: Band }[] = [
  { min: 90, band: { id: "sangat-kuat", label: "Sangat kuat" } },
  { min: 80, band: { id: "kuat", label: "Kuat" } },
  { min: 70, band: { id: "menjanjikan", label: "Menjanjikan" } },
  { min: 60, band: { id: "lemah", label: "Lemah" } },
  { min: 0, band: { id: "belum-siap", label: "Belum siap" } },
];
export const bandDari = (skor: number): Band => (BAND.find((b) => skor >= b.min) ?? BAND[BAND.length - 1]).band;

const lokasi = (k: Kalimat) => `Paragraf ${k.paragraf}, kalimat ${k.urut}`;
const hitungKata = (s: string) => (s.match(/[\p{L}\p{N}]+/gu) ?? []).length;
const tanpaPenanda = (s: string) => s.replace(/^\s*\d+[.)]\s+/, "");
const punyaAngka = (s: string) => RE_ANGKA.test(tanpaPenanda(s));

/** Paragraphs are separated by line breaks; sentences end with . ! ? Every sentence is an exact slice of the input. */
export function pecahKalimat(teks: string): Kalimat[] {
  const out: Kalimat[] = [];
  const paragraf = teks.split(/\n+/).map((p) => p.trim()).filter(Boolean);
  paragraf.forEach((p, i) => {
    let urut = 0;
    for (const bagian of p.split(/(?<=[.!?])\s+/)) {
      const s = bagian.trim();
      if (s && /[\p{L}\p{N}]/u.test(s)) out.push({ teks: s, paragraf: i + 1, urut: ++urut });
    }
  });
  return out;
}

export function sinyalKalimat(s: string): Sinyal {
  return { angka: punyaAngka(s), sumber: RE_SUMBER.test(s), nalar: RE_NALAR.test(s), keterbatasan: RE_BATAS.test(s) };
}

/** A quote is valid only when it appears verbatim in the submitted text. */
export const kutipanValid = (teks: string, kutipan: string) => kutipan.length > 0 && teks.includes(kutipan);

function kataKunci(k: Kriteria, juknis: string): string[] {
  const hit = LEKSIKON.find(([re]) => re.test(k.nama));
  const dasar = hit ? hit[1] : [];
  const dariNama = (k.nama.toLowerCase().match(/\p{L}{5,}/gu) ?? []).filter((w) => !STOP.has(w));
  const dariJuknis = /tema|kesesuaian|relevansi/i.test(k.nama)
    ? (juknis.toLowerCase().split(/\n/).find((l) => /\btema\b/.test(l))?.match(/\p{L}{5,}/gu) ?? []).filter((w) => !STOP.has(w) && w !== "tema")
    : [];
  return [...new Set([...dasar, ...dariNama, ...dariJuknis])];
}

const cocok = (s: string, kunci: string[]) => {
  const t = s.toLowerCase();
  return kunci.some((w) => (w.length <= 3 ? new RegExp(`\\b${w}\\b`).test(t) : t.includes(w)));
};

const bobotSinyal = (s: Sinyal) => Number(s.angka) + Number(s.sumber) + Number(s.nalar) + Number(s.keterbatasan);

function nilaiIsi(k: Kriteria, kalimat: Kalimat[], juknis: string): HasilKriteria {
  const kunci = kataKunci(k, juknis);
  const umum = kunci.length === 0;
  const relevan = kalimat.filter((x) => !judulBagian(x.teks) && (umum ? bobotSinyal(sinyalKalimat(x.teks)) > 0 || RE_KLAIM.test(x.teks) : cocok(x.teks, kunci)));
  const kelemahan: Kelemahan[] = [];
  const rekomendasi: string[] = [];
  const kosong: Sinyal = { angka: false, sumber: false, nalar: false, keterbatasan: false };
  if (!relevan.length) {
    kelemahan.push({
      kriteria: k.nama, lokasi: "Seluruh karya", bukti: null, tingkat: k.bobot >= 25 ? "kritis" : "besar",
      masalah: `Tidak ada kalimat yang membahas ${k.nama.toLowerCase()}.`,
      dampak: `Skor kriteria ini 10 dari 100 (bobot ${k.bobot}%).`,
      perbaikan: `Tulis satu paragraf khusus tentang ${k.nama.toLowerCase()}, lengkap dengan angka dan sumbernya.`,
      standarMinimum: "Minimal satu kalimat dengan angka yang bisa diperiksa dan dari mana angka itu didapat.",
    });
    return { nama: k.nama, bobot: k.bobot, jenis: "isi", skor: 10, batas: "Tidak ada kalimat yang membahas kriteria ini", sinyal: kosong, bukti: [], kelemahan, rekomendasi: [kelemahan[0].perbaikan] };
  }
  const sinyal = relevan.reduce<Sinyal>((a, x) => {
    const s = sinyalKalimat(x.teks);
    return { angka: a.angka || s.angka, sumber: a.sumber || s.sumber, nalar: a.nalar || s.nalar, keterbatasan: a.keterbatasan || s.keterbatasan };
  }, kosong);
  let skor = 20 + (sinyal.angka ? 20 : 0) + (sinyal.sumber ? 20 : 0) + (sinyal.nalar ? 15 : 0) + (sinyal.keterbatasan ? 15 : 0) + Math.min(10, (relevan.length - 1) * 5);
  const mengambang = relevan.flatMap((x) => x.teks.match(RE_MENGAMBANG) ?? []);
  if (mengambang.length >= 2) {
    skor -= 10;
    const x = relevan.find((r) => (r.teks.match(RE_MENGAMBANG) ?? []).length > 0) ?? relevan[0];
    kelemahan.push({
      kriteria: k.nama, lokasi: lokasi(x), bukti: x.teks, tingkat: "kecil",
      masalah: `Kata mengambang (${[...new Set(mengambang.map((w) => w.toLowerCase()))].join(", ")}) tidak bisa diperiksa juri.`,
      dampak: "−10 poin", perbaikan: "Ganti kata sifat dengan ukuran: berapa, dibanding apa, menurut siapa.",
      standarMinimum: "Tidak ada kata sifat penilaian tanpa ukuran.",
    });
  }
  const klaim = relevan.filter((x) => RE_KLAIM.test(x.teks) && !punyaAngka(x.teks) && !RE_SUMBER.test(x.teks));
  if (klaim.length) {
    skor -= Math.min(15, klaim.length * 5);
    for (const x of klaim.slice(0, 3)) {
      kelemahan.push({
        kriteria: k.nama, lokasi: lokasi(x), bukti: x.teks, tingkat: "besar",
        masalah: "Klaim besar tanpa angka atau sumber di kalimat yang sama.",
        dampak: "−5 poin", perbaikan: "Sertakan angka hasil pengukuran dan dari mana angka itu didapat, atau lunakkan klaimnya.",
        standarMinimum: "Setiap klaim besar diikuti angka dan sumbernya.",
      });
    }
  }
  let batas: string | null = null;
  if (!sinyal.angka && !sinyal.sumber) batas = "Tanpa angka dan tanpa sumber: maksimal 40";
  else if (!sinyal.sumber) batas = "Ada angka, tapi tidak disebut dari mana: maksimal 60";
  else if (!sinyal.angka) batas = "Ada sumber atau metode, tapi tanpa angka: maksimal 60";
  const plafon = !sinyal.angka && !sinyal.sumber ? 40 : !sinyal.angka || !sinyal.sumber ? 60 : 100;
  const sebelum = skor;
  skor = Math.max(0, Math.min(plafon, skor));
  const contoh = relevan[0];
  const tambah = (cek: boolean, masalah: string, perbaikan: string, standar: string, tingkat: Tingkat) => {
    if (cek) return;
    kelemahan.push({ kriteria: k.nama, lokasi: lokasi(contoh), bukti: contoh.teks, tingkat, masalah, dampak: batas && sebelum > skor ? `Skor dibatasi: ${batas.toLowerCase()}` : "Tidak mendapat poin untuk unsur ini", perbaikan, standarMinimum: standar });
    rekomendasi.push(perbaikan);
  };
  tambah(sinyal.angka, `Bagian ${k.nama.toLowerCase()} tidak memuat angka atau ukuran.`, `Tambahkan angka yang bisa diperiksa untuk ${k.nama.toLowerCase()}: jumlah sampel, persentase, durasi, atau biaya.`, "Minimal satu angka hasil pengukuran sendiri atau dari sumber tertulis.", "besar");
  tambah(sinyal.sumber, `Bagian ${k.nama.toLowerCase()} tidak menyebut sumber atau cara memperoleh data.`, `Sebutkan dari mana bukti ${k.nama.toLowerCase()} didapat: survei, pengukuran, wawancara, atau referensi tertulis.`, "Sumber atau metode disebut di kalimat yang sama dengan klaimnya.", "besar");
  tambah(sinyal.nalar, "Klaim tidak dihubungkan dengan alasannya.", "Hubungkan bukti dan klaim dengan penalaran: karena, sehingga, maka.", "Setiap klaim utama punya alasan yang eksplisit.", "sedang");
  tambah(sinyal.keterbatasan, "Tidak ada pengakuan keterbatasan atau risiko.", `Akui satu keterbatasan ${k.nama.toLowerCase()} dan bagaimana kamu menanganinya.`, "Minimal satu keterbatasan atau risiko disebut terang-terangan.", "kecil");
  const bukti = relevan
    .slice()
    .sort((a, b) => bobotSinyal(sinyalKalimat(b.teks)) - bobotSinyal(sinyalKalimat(a.teks)) || a.paragraf - b.paragraf || a.urut - b.urut)
    .slice(0, 2)
    .map((x) => ({ teks: x.teks, lokasi: lokasi(x) }));
  return { nama: k.nama, bobot: k.bobot, jenis: "isi", skor, batas, sinyal, bukti, kelemahan, rekomendasi };
}

function nilaiPenyajian(k: Kriteria, teks: string, kalimat: Kalimat[]): HasilKriteria {
  const paragraf = teks.split(/\n+/).filter((p) => p.trim()).length;
  const judul = kalimat.filter((x) => judulBagian(x.teks));
  const pustaka = adaPustaka(kalimat);
  const kata = hitungKata(teks);
  const rataKata = kalimat.length ? kata / kalimat.length : kata;
  const kelemahan: Kelemahan[] = [];
  const rekomendasi: string[] = [];
  const syarat: [boolean, number, string, string, string, Tingkat][] = [
    [paragraf >= 3, 15, "Karya belum dipecah menjadi paragraf yang jelas.", "Pecah karya menjadi paragraf per gagasan.", "Minimal tiga paragraf.", "sedang"],
    [judul.length >= 2, 15, "Tidak ada judul bagian (mis. Latar Belakang, Metode, Hasil, Kesimpulan).", "Beri judul bagian supaya juri bisa menemukan metode dan hasil dengan cepat.", "Minimal dua judul bagian.", "sedang"],
    [rataKata <= 25, 15, `Kalimat rata-rata ${Math.round(rataKata)} kata, terlalu panjang untuk dibaca cepat.`, "Pendekkan kalimat; satu kalimat, satu gagasan.", "Rata-rata kalimat maksimal 25 kata.", "kecil"],
    [Boolean(pustaka), 15, "Tidak ada daftar pustaka atau referensi.", "Tambahkan daftar pustaka berisi sumber yang kamu kutip.", "Ada bagian Daftar Pustaka atau Referensi.", "besar"],
    [kata >= 150, 10, `Karya hanya ${kata} kata, belum cukup untuk dinilai penuh.`, "Kembangkan isi sampai setidaknya 150 kata.", "Minimal 150 kata.", "sedang"],
  ];
  let skor = 30;
  for (const [ok, poin, masalah, perbaikan, standar, tingkat] of syarat) {
    if (ok) skor += poin;
    else {
      kelemahan.push({ kriteria: k.nama, lokasi: "Struktur karya", bukti: null, masalah, dampak: `Tidak mendapat ${poin} poin`, tingkat, perbaikan, standarMinimum: standar });
      rekomendasi.push(perbaikan);
    }
  }
  const batas = kata < 80 ? "Karya di bawah 80 kata: maksimal 40" : kata < 300 ? "Karya di bawah 300 kata: maksimal 75" : null;
  if (batas) skor = Math.min(kata < 80 ? 40 : 75, skor);
  const bukti = (judul.length ? judul : kalimat.slice(0, 1)).slice(0, 3).map((x) => ({ teks: x.teks, lokasi: lokasi(x) }));
  const kosong: Sinyal = { angka: false, sumber: Boolean(pustaka), nalar: false, keterbatasan: false };
  return { nama: k.nama, bobot: k.bobot, jenis: "penyajian", skor, batas, sinyal: kosong, bukti, kelemahan, rekomendasi };
}

const URUT_TINGKAT: Record<Tingkat, number> = { kritis: 0, besar: 1, sedang: 2, kecil: 3 };

export function evaluasiKarya({ teks, kriteria, juknis = "" }: { teks: string; kriteria: Kriteria[]; juknis?: string }): Evaluasi {
  const bersih = String(teks ?? "");
  const kalimat = pecahKalimat(bersih);
  const hasil = kriteria.map((k) => (PENYAJIAN.test(k.nama) ? nilaiPenyajian(k, bersih, kalimat) : nilaiIsi(k, kalimat, juknis)));
  for (const h of hasil) h.bukti = h.bukti.filter((b) => kutipanValid(bersih, b.teks));
  for (const h of hasil) {
    if (!h.bukti.length && h.skor > 40) {
      h.skor = 40;
      h.batas = "Tanpa kutipan bukti dari karya: maksimal 40";
    }
  }
  const totalBobot = hasil.reduce((a, h) => a + h.bobot, 0) || 1;
  const skorKriteria = Math.round(hasil.reduce((a, h) => a + h.skor * h.bobot, 0) / totalBobot);
  const kata = hitungKata(bersih);
  let batasTotal: string | null = null;
  let total = skorKriteria;
  const batasan: [boolean, number, string][] = [
    [kata < 80, 40, "Karya di bawah 80 kata: skor akhir maksimal 40"],
    [!kalimat.some((x) => !judulBagian(x.teks) && RE_SUMBER.test(x.teks)) && !adaPustaka(kalimat), 59, "Tidak ada satu pun sumber atau metode di seluruh karya: skor akhir maksimal 59"],
    [kata < 300 && total > 75, 75, "Karya di bawah 300 kata: bukti belum cukup untuk skor di atas 75"],
  ];
  const ketat = batasan.filter(([berlaku]) => berlaku).sort((a, b) => a[1] - b[1])[0];
  if (ketat) {
    batasTotal = ketat[2];
    total = Math.min(ketat[1], total);
  }
  const kelemahan = hasil
    .flatMap((h) => h.kelemahan.map((w) => ({ w, bobot: h.bobot })))
    .sort((a, b) => URUT_TINGKAT[a.w.tingkat] - URUT_TINGKAT[b.w.tingkat] || b.bobot - a.bobot)
    .map((x) => x.w);
  const rekomendasi = [...new Set(kelemahan.map((w) => w.perbaikan))].slice(0, 3);
  return {
    kriteria: hasil, skorKriteria, total, batasTotal, band: bandDari(total), kelemahan, rekomendasi,
    statistik: { kata, paragraf: bersih.split(/\n+/).filter((p) => p.trim()).length, kalimat: kalimat.length },
  };
}
