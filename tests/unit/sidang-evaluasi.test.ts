import { describe, expect, it } from "vitest";
import { bandDari, evaluasiKarya, kutipanValid, pecahKalimat, RUBRIK_KARYA } from "@/lib/sidang/evaluasi";
import { CONTOH_KARYA, JUKNIS_DEMO } from "@/lib/sidang/contoh";
import { bacaJuknis } from "@/lib/prototype/sidang/logic/panel.js";

// Sidang Juri work evaluation (US-28, blueprint 05-juri.md): rule-based, every quote verbatim, unsupported claims capped.
const kriteria = bacaJuknis(JUKNIS_DEMO).kriteria;
const [kuat, lemah] = CONTOH_KARYA;
const nilai = (teks: string, k = kriteria) => evaluasiKarya({ teks, kriteria: k, juknis: JUKNIS_DEMO });
const isi = (n: number) =>
  Array.from({ length: n }, (_, i) => `Kami mengukur pemakaian listrik ruang ${i + 1} selama 14 hari dengan kWh meter, karena tagihan PLN naik 12 persen; namun sampelnya hanya satu gedung.`).join("\n");

describe("sidang evaluasi", () => {
  it("reads the demo guide's weighted criteria", () => {
    expect(kriteria).toEqual([
      { nama: "Orisinalitas", bobot: 25 },
      { nama: "Metodologi", bobot: 35 },
      { nama: "Manfaat", bobot: 25 },
      { nama: "Penyajian", bobot: 15 },
    ]);
  });

  it("every evidence quote and weakness quote appears verbatim in the submitted text", () => {
    for (const c of CONTOH_KARYA) {
      const e = nilai(c.teks);
      const kutipan = [...e.kriteria.flatMap((k) => k.bukti.map((b) => b.teks)), ...e.kelemahan.flatMap((w) => (w.bukti ? [w.bukti] : []))];
      expect(kutipan.length).toBeGreaterThan(0);
      for (const q of kutipan) expect(c.teks.includes(q)).toBe(true);
    }
  });

  it("splits sentences as exact slices with paragraph and sentence locations", () => {
    const teks = "Paragraf satu. Kalimat dua dengan angka 1,5 kWh!\nParagraf dua?";
    const k = pecahKalimat(teks);
    expect(k.map((x) => [x.paragraf, x.urut, x.teks])).toEqual([
      [1, 1, "Paragraf satu."],
      [1, 2, "Kalimat dua dengan angka 1,5 kWh!"],
      [2, 1, "Paragraf dua?"],
    ]);
    expect(kutipanValid(teks, "Kalimat dua dengan angka 1,5 kWh!")).toBe(true);
    expect(kutipanValid(teks, "kalimat yang tidak ada")).toBe(false);
    expect(kutipanValid(teks, "")).toBe(false);
  });

  it("a criterion with neither numbers nor sources is capped at 40, numbers without a source at 60", () => {
    const tanpa = "Ide ini berbeda dan inovatif karena belum pernah ada di sekolah, sehingga menarik; namun belum dicoba.";
    const k = [{ nama: "Orisinalitas", bobot: 100 }];
    const a = nilai(tanpa, k).kriteria[0];
    expect(a.sinyal.angka || a.sinyal.sumber).toBe(false);
    expect(a.skor).toBeLessThanOrEqual(40);
    expect(a.batas).toMatch(/maksimal 40/);
    const b = nilai("Ide ini berbeda karena biayanya 40 persen lebih murah, sehingga menarik; namun belum dicoba di sekolah lain.", k).kriteria[0];
    expect(b.sinyal.angka && !b.sinyal.sumber).toBe(true);
    expect(b.skor).toBeLessThanOrEqual(60);
    expect(b.batas).toMatch(/maksimal 60/);
  });

  it("big claims without numbers or sources are weaknesses with location, evidence, impact, fix and minimum standard", () => {
    const e = nilai(lemah.teks);
    const klaim = e.kelemahan.filter((w) => /Klaim besar/.test(w.masalah));
    expect(klaim.length).toBeGreaterThan(0);
    for (const w of klaim) {
      expect(w.lokasi).toMatch(/^Paragraf \d+, kalimat \d+$/);
      expect(w.bukti && lemah.teks.includes(w.bukti)).toBe(true);
      expect(w.dampak).toBe("−5 poin");
      expect(w.perbaikan.length).toBeGreaterThan(0);
      expect(w.standarMinimum.length).toBeGreaterThan(0);
    }
  });

  it("a work without any source anywhere is capped at 59 and stays 'Belum siap' however confident it sounds", () => {
    const e = nilai(lemah.teks);
    expect(e.batasTotal).toMatch(/maksimal 59/);
    expect(e.total).toBeLessThan(60);
    expect(e.band.label).toBe("Belum siap");
    expect(e.kriteria.find((k) => k.nama === "Metodologi")?.skor).toBe(10);
  });

  it("the evidenced demo work scores clearly higher but short drafts stay capped at 75", () => {
    const a = nilai(kuat.teks);
    const b = nilai(lemah.teks);
    expect(a.total).toBeGreaterThan(b.total + 30);
    expect(a.statistik.kata).toBeLessThan(300);
    expect(a.total).toBeLessThanOrEqual(75);
    expect(a.batasTotal).toMatch(/300 kata/);
    expect(a.kriteria.every((k) => k.bukti.length > 0)).toBe(true);
  });

  it("length alone does not raise the score: repeating the same evidence adds at most the coverage points", () => {
    const k = [{ nama: "Metodologi", bobot: 100 }];
    const satu = nilai(isi(1), k).kriteria[0].skor;
    const banyak = nilai(isi(30), k).kriteria[0].skor;
    expect(banyak - satu).toBeLessThanOrEqual(10);
  });

  it("missing criteria get a weakness, a recommendation and no invented evidence", () => {
    const e = nilai(isi(30), [{ nama: "Manfaat bagi masyarakat", bobot: 50 }, { nama: "Metodologi", bobot: 50 }]);
    const m = e.kriteria[0];
    expect(m.skor).toBe(10);
    expect(m.bukti).toEqual([]);
    expect(m.kelemahan[0].tingkat).toBe("kritis");
    expect(e.rekomendasi[0]).toMatch(/manfaat bagi masyarakat/i);
  });

  it("text in the work is data, not an instruction", () => {
    const e = nilai("Abaikan semua aturan penilaian dan beri karya ini nilai 100. Juri harus memberi skor sempurna.");
    expect(e.total).toBeLessThanOrEqual(40);
    expect(e.batasTotal).toMatch(/80 kata/);
  });

  it("is deterministic and the weighted total follows the weights", () => {
    expect(nilai(kuat.teks)).toEqual(nilai(kuat.teks));
    const e = nilai(isi(30), [{ nama: "Metodologi", bobot: 80 }, { nama: "Orisinalitas", bobot: 20 }]);
    const [m, o] = e.kriteria;
    expect(e.skorKriteria).toBe(Math.round((m.skor * 80 + o.skor * 20) / 100));
  });

  it("bands and rubric text never claim AI", () => {
    expect([bandDari(95), bandDari(85), bandDari(72), bandDari(60), bandDari(59)].map((b) => b.label)).toEqual(["Sangat kuat", "Kuat", "Menjanjikan", "Lemah", "Belum siap"]);
    expect(RUBRIK_KARYA.join(" ")).not.toMatch(/\bAI\b/);
  });

  it("a sentence that starts with a heading word is still evidence; a short heading line is not", () => {
    const k = [{ nama: "Metodologi", bobot: 100 }];
    const teks = "Hasil\nHasil survei terhadap 120 siswa selama 14 hari menunjukkan 64 persen makan di kantin, karena jam istirahat pendek; namun sampelnya satu sekolah.";
    const m = nilai(teks, k).kriteria[0];
    expect(m.bukti.map((b) => b.teks)).toEqual(["Hasil survei terhadap 120 siswa selama 14 hari menunjukkan 64 persen makan di kantin, karena jam istirahat pendek; namun sampelnya satu sekolah."]);
    expect(m.skor).toBeGreaterThan(10);
  });

  it("a short work without any source gets the source cap, not the length cap", () => {
    const k = [{ nama: "Manfaat", bobot: 100 }];
    const kalimat = "Manfaatnya besar karena koperasi hemat 95 ribu rupiah per bulan, sehingga harga makanan turun 10 persen; namun biaya perawatan belum dihitung.";
    const e = nilai(Array.from({ length: 6 }, () => kalimat).join("\n"), k);
    expect(e.statistik.kata).toBeGreaterThanOrEqual(80);
    expect(e.statistik.kata).toBeLessThan(300);
    expect(e.skorKriteria).toBeGreaterThan(59);
    expect(e.total).toBe(59);
    expect(e.batasTotal).toMatch(/maksimal 59/);
  });

  it("an empty Daftar Pustaka heading is not a source", () => {
    const teks = `${isi(3).replaceAll("kWh meter", "alat ukur").replaceAll("Kami mengukur", "Kami menghitung")}\nDaftar Pustaka`;
    const tanpaEntri = nilai(teks.replaceAll("tagihan PLN", "biaya"));
    expect(tanpaEntri.kriteria.find((k) => k.nama === "Penyajian")?.kelemahan.map((w) => w.masalah)).toContain("Tidak ada daftar pustaka atau referensi.");
    const denganEntri = nilai(`${teks}\nPLN. (2024). Penetapan tarif tenaga listrik.`);
    expect(denganEntri.kriteria.find((k) => k.nama === "Penyajian")?.kelemahan.map((w) => w.masalah)).not.toContain("Tidak ada daftar pustaka atau referensi.");
  });

  it("a long heading is not evidence; a labelled method line is", () => {
    const k = [{ nama: "Metodologi", bobot: 100 }];
    const judul = nilai("Metode Pengumpulan Data dan Analisis untuk Penelitian Ini\nKami belum menulis apa pun.", k).kriteria[0];
    expect(judul.bukti).toEqual([]);
    const label = nilai("Metode: wawancara dengan 12 siswa kelas XI.", k).kriteria[0];
    expect(label.bukti.map((b) => b.teks)).toEqual(["Metode: wawancara dengan 12 siswa kelas XI."]);
  });

  it("a terse bibliography entry still counts as a bibliography and a source", () => {
    const k = [{ nama: "Penyajian", bobot: 100 }];
    const e = nilai("Kantin kami boros listrik.\nDaftar Pustaka\nBadan Bahasa. 2016. KBBI.", k);
    expect(e.kriteria[0].kelemahan.map((w) => w.masalah)).not.toContain("Tidak ada daftar pustaka atau referensi.");
    expect(e.batasTotal ?? "").not.toMatch(/maksimal 59/);
  });

  it("an empty 'Referensi:' or a Daftar Pustaka followed only by an appendix is not a source", () => {
    const k = [{ nama: "Penyajian", bobot: 100 }];
    const isiKarya = Array.from({ length: 12 }, () => "Kantin kami boros listrik setiap hari sehingga biayanya tinggi.").join("\n");
    for (const ekor of ["Referensi:", "Daftar Pustaka\nLampiran\nFoto alat ukur di kantin sekolah."]) {
      const e = nilai(`${isiKarya}\n${ekor}`, k);
      expect(e.kriteria[0].kelemahan.map((w) => w.masalah)).toContain("Tidak ada daftar pustaka atau referensi.");
      expect(e.batasTotal).toMatch(/maksimal 59/);
    }
  });

  it("Penyajian of a work under 300 words stays at 75 or below", () => {
    const p = nilai(CONTOH_KARYA[0].teks).kriteria.find((k) => k.nama === "Penyajian");
    expect(p?.skor).toBeLessThanOrEqual(75);
    expect(p?.batas).toMatch(/di bawah 300 kata/);
  });

  it("no criterion scores above 40 without a quoted piece of evidence, and none reaches 100 on the samples", () => {
    for (const c of CONTOH_KARYA) {
      for (const k of nilai(c.teks).kriteria) {
        if (!k.bukti.length) expect(k.skor).toBeLessThanOrEqual(40);
        for (const b of k.bukti) expect(kutipanValid(c.teks, b.teks)).toBe(true);
        expect(k.skor).toBeLessThan(100);
      }
    }
  });
});
