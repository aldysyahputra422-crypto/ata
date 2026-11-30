import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "./jam";

// Sidang Juri (US-28, blueprint 05-juri.md). Signed out, no Supabase: everything runs on the device with DATA DEMO samples.
// The evaluation is a rule-based simulation; the page must say so and never call it AI.
const features = { activeSlots: { status: "final", limit: 1 } };
const out = {
  slot_limits: { free: 1, pro: 3 }, config: { google: true, payments: false }, ai: { mode: "B", connections: 0, search_connections: 0 },
  signed_in: false, user: null, plan: { plan: "free", status: "free", sources: [], features },
};
const KUAT = "Karena data survei 120 siswa selama dua minggu menunjukkan 64 persen memilih makan di kantin, metode ini bisa dicek ulang; keterbatasannya sampel hanya satu sekolah.";

const open = async (page: Page, query = "") => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.route("**/api/v1/me", (route) => route.fulfill({ json: out }));
  await page.goto("/sidang" + query);
  await expect(page.getByRole("heading", { name: "Sidang Juri", level: 1 })).toBeVisible();
};
const periksa = async (page: Page) => {
  const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze();
  expect(violations).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
};
// axe can miss text on translucent cards; compute the ratio against the blended card background ourselves
const kontras = async (page: Page, selector: string) =>
  page.locator(selector).evaluateAll((els) => {
    const rgba = (c: string) => (c.match(/[\d.]+/g) ?? []).map(Number).concat(1).slice(0, 4);
    const lum = ([r, g, b]: number[]) => {
      const f = (v: number) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
      return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
    };
    const latar = (el: Element | null): number[] => {
      if (!el) return [255, 255, 255];
      const [r, g, b, a] = rgba(getComputedStyle(el).backgroundColor);
      if (a >= 1) return [r, g, b];
      const [pr, pg, pb] = latar(el.parentElement);
      return [r * a + pr * (1 - a), g * a + pg * (1 - a), b * a + pb * (1 - a)];
    };
    return els.map((el) => {
      const [l1, l2] = [lum(rgba(getComputedStyle(el).color)), lum(latar(el))].sort((a, b) => b - a);
      return Math.round(((l1 + 0.05) / (l2 + 0.05)) * 100) / 100;
    });
  });
const pakaiContoh = async (page: Page, judul: RegExp) => {
  await page.getByRole("button", { name: "Mulai sidang baru" }).click();
  await expect(page.getByRole("heading", { name: "Juknis dan karyamu" })).toBeVisible();
  await page.getByRole("button", { name: judul }).click();
  await expect(page.getByLabel(/Juknis lomba/)).toHaveValue(/Metodologi \(35%\)/);
  await page.getByRole("button", { name: "Lanjut ke panel juri" }).click();
  await expect(page.getByRole("heading", { name: "Panel jurimu" })).toBeVisible();
};

test.describe("sidang juri", () => {
  test("reachable from Tanya Ata; the Tanya Ata tab stays current", async ({ page }, info) => {
    await page.route("**/api/v1/me", (route) => route.fulfill({ json: out }));
    await page.goto("/ata");
    await page.getByRole("link", { name: /Sidang Juri/ }).click();
    await expect(page).toHaveURL(/\/sidang$/);
    const nav = page.locator(info.project.name === "mobile" ? "#tabbar" : "#rail");
    await expect(nav.getByRole("link", { name: "Tanya Ata" })).toHaveAttribute("aria-current", "page");
  });

  test("full flow: demo work, fictional panel, hearing, evidenced evaluation, history, reset", async ({ page }) => {
    await open(page);
    await expect(page.getByText("Simulasi berbasis aturan, bukan AI.")).toBeVisible();
    await expect(page.getByText(/bukan nilai resmi\s+penyelenggara atau juri sungguhan/)).toBeVisible();
    await periksa(page);

    await page.getByRole("button", { name: "Mulai sidang baru" }).click();
    await page.getByRole("button", { name: "Lanjut ke panel juri" }).click();
    await expect(page.locator("#sj-galat")).toHaveText(/Tempel teks karyamu dulu/);
    await page.getByRole("button", { name: /Panel surya mini/ }).click();
    await expect(page.getByLabel(/Teks karya/)).toHaveValue(/312 kWh/);
    await expect(page.locator(".sj-setup .label-demo").first()).toHaveText("DATA DEMO");
    await periksa(page);
    await page.getByRole("button", { name: "Lanjut ke panel juri" }).click();

    await expect(page.locator(".sj-judge")).toHaveCount(4);
    await expect(page.getByText("Semua juri adalah karakter fiktif.", { exact: false })).toBeVisible();
    await expect(page.locator(".sj-criteria li")).toHaveText([/Orisinalitas\s*25%/, /Metodologi\s*35%/, /Manfaat\s*25%/, /Penyajian\s*15%/]);
    const sebelum = await page.locator(".sj-judge strong").allTextContents();
    await page.getByRole("button", { name: "Acak panel lain" }).click();
    await expect.poll(() => page.locator(".sj-judge strong").allTextContents()).not.toEqual(sebelum);
    await periksa(page);

    await page.getByRole("button", { name: "Mulai tanya-jawab" }).click();
    await expect(page.locator(".sj-hearing .pill")).toHaveText("Pertanyaan 1 dari 8");
    await page.getByRole("button", { name: "Kirim jawaban" }).click();
    await expect(page.locator("#sj-jawab-galat")).toHaveText("Tulis jawabanmu dulu.");
    await periksa(page);
    // the first answer is weak, so that judge presses once more (prototype sesi.js jawab)
    await page.getByLabel("Jawabanmu").fill("Bagus kok.");
    await page.getByRole("button", { name: "Kirim jawaban" }).click();
    await expect(page.locator(".sj-desak")).toBeVisible();
    await expect(page.locator(".sj-hearing .pill")).toHaveText("Pertanyaan 2 dari 9");
    for (let i = 2; i <= 9; i++) {
      await expect(page.locator(".sj-hearing .pill")).toHaveText(`Pertanyaan ${i} dari 9`);
      await page.getByLabel("Jawabanmu").fill(KUAT);
      await page.getByRole("button", { name: "Kirim jawaban" }).click();
    }

    await expect(page.getByRole("heading", { level: 1 })).toHaveText(/Skor karya 75 dari 100 · Menjanjikan/);
    await expect(page.locator(".sj-result-hero .label-demo")).toHaveText("DATA DEMO");
    await expect(page.getByText("Simulasi, bukan nilai resmi")).toBeVisible();
    await expect(page.getByText(/Karya di bawah 300 kata/).first()).toBeVisible();
    await expect(page.locator(".sj-result-hero .eyebrow")).toHaveText(/Evaluasi selesai · LKTI Pelajar Hemat Energi 2026/);
    for (const r of await kontras(page, ".sj-result-hero :is(.eyebrow, h1, p, .small)")) expect(r).toBeGreaterThanOrEqual(4.5);
    await expect(page.locator(".sj-hasil > .card .sj-criteria li")).toHaveCount(4);
    await expect(page.locator(".sj-hasil > .card .sj-criteria li").nth(1)).toHaveText(/Metodologi\s*\(bobot 35%\)\s*85/);
    const bukti = page.locator(".sj-kriteria").first().locator(".sj-bukti blockquote").first();
    await expect(bukti).toContainText("Gagasan kami berbeda dari pemasangan panel biasa");
    await expect(page.locator(".sj-kriteria").first().getByText(/Paragraf \d+, kalimat \d+/).first()).toBeVisible();
    await expect(page.getByRole("heading", { name: "Rekomendasi perbaikan" })).toBeVisible();
    await expect(page.locator(".sj-rekomendasi li").first()).not.toBeEmpty();
    await expect(page.getByRole("heading", { name: "Tanya-jawab dengan juri fiktif" })).toBeVisible();
    // "AI" may only appear in the "bukan AI" disclaimer
    expect((await page.locator("main").innerText()).replaceAll("bukan AI", "")).not.toMatch(/\bAI\b/);
    await periksa(page);

    await page.getByRole("button", { name: "Lihat riwayat" }).click();
    await expect(page.locator(".sj-hist")).toHaveCount(1);
    await expect(page.locator(".sj-hist")).toContainText("Selesai");
    await expect(page.locator(".sj-hist")).toContainText("skor karya 75");
    await expect(page.locator(".sj-hist .label-demo")).toHaveText("DATA DEMO");
    await periksa(page);

    await page.reload();
    await expect(page.getByRole("heading", { name: "Riwayat sidang" })).toBeVisible();
    await expect(page.locator(".sj-hist")).toHaveCount(1);
    await page.getByRole("button", { name: "Hapus data Sidang Juri" }).click();
    await expect(page.locator(".toast")).toHaveText("Data Sidang Juri di perangkat ini dihapus");
    await expect(page.getByRole("heading", { name: "Sidang Juri", level: 1 })).toBeVisible();
    expect(await page.evaluate(() => [localStorage.getItem("ata-demo-sidang"), localStorage.getItem("ata-demo-riwayat-sidang")])).toEqual([null, null]);
    await page.getByRole("button", { name: "Riwayat sidang" }).click();
    await expect(page.getByRole("heading", { name: "Belum ada sidang" })).toBeVisible();
  });

  test("confident claims without numbers or sources stay capped", async ({ page }) => {
    await open(page, "?tema=gelap");
    for (const r of await kontras(page, ".sj-hero__band :is(.eyebrow, h1, p)")) expect(r).toBeGreaterThanOrEqual(4.5);
    await pakaiContoh(page, /Draf penuh klaim tanpa bukti/);
    await page.getByRole("button", { name: "Lewati, nilai karya saja" }).click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(/Skor karya 25 dari 100 · Belum siap/);
    await expect(page.getByText(/Batas skor akhir: .*maksimal 59/)).toBeVisible();
    await expect(page.getByText("Batas: Tanpa angka dan tanpa sumber: maksimal 40").first()).toBeAttached();
    await expect(page.getByText("Klaim besar tanpa angka atau sumber di kalimat yang sama.").first()).toBeAttached();
    await expect(page.getByText(/Tanya-jawab dilewati/)).toBeVisible();
    await periksa(page);
    for (const r of await kontras(page, ".sj-result-hero :is(.eyebrow, h1, p, .small)")) expect(r).toBeGreaterThanOrEqual(4.5);
  });

  test("ending a hearing early keeps it in history to continue", async ({ page }) => {
    await open(page, "?tema=terang");
    await pakaiContoh(page, /Panel surya mini/);
    await page.getByRole("button", { name: "Mulai tanya-jawab" }).click();
    await page.getByLabel("Jawabanmu").fill(KUAT);
    await page.getByRole("button", { name: "Kirim jawaban" }).click();
    await expect(page.locator(".sj-hearing .pill")).toHaveText("Pertanyaan 2 dari 8");
    await page.getByRole("button", { name: "Akhiri" }).click();
    await expect(page.locator(".sj-hist")).toContainText("Belum selesai");
    await expect(page.locator(".sj-hist")).toContainText("1 dari 8 pertanyaan dijawab");
    await page.getByRole("button", { name: "Lanjutkan" }).click();
    await expect(page.locator(".sj-hearing .pill")).toHaveText("Pertanyaan 2 dari 8");
  });

  test("Latihan Sidang Juri in Detail lomba opens /sidang in the same tab with that competition", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.route("**/api/v1/me", (route) => route.fulfill({ json: out }));
    await page.route("**/api/v1/user-competitions", (route) => route.fulfill({ json: { items: [], plan: "free", slot_limit: 1 } }));
    await page.addInitScript(() => {
      if (sessionStorage.getItem("sj-uji")) return;
      sessionStorage.setItem("sj-uji", "1");
      localStorage.setItem("ata-demo-sidang", JSON.stringify({ langkah: "siapkan", lomba: "Lomba lain", juknisTeks: "Juknis lomba lain", karya: "Karya untuk lomba lain.", contohId: null, seed: 1, sesi: null }));
    });
    await page.goto("/lomba#lomba-detail");
    const detail = page.locator('#screen[data-layar="lomba-detail"]');
    await expect(detail).toBeVisible();
    const nama = (await detail.locator("h1").innerText()).trim();
    expect(await page.locator('a[href*="claude.ai"]').count()).toBe(0);
    const tautan = detail.getByRole("link", { name: /Latihan Sidang Juri/ });
    await expect(tautan).toHaveAttribute("href", /^\/sidang\?lomba=/);
    await expect(tautan).not.toHaveAttribute("target", /.*/);
    await tautan.click();
    await expect(page).toHaveURL(/\/sidang$/);
    await expect(page.getByRole("heading", { name: "Juknis dan karyamu" })).toBeVisible();
    await expect(page.getByLabel("Nama lomba")).toHaveValue(nama);
    await expect(page.getByLabel(/Teks karya/)).toHaveValue("");
    expect(page.context().pages()).toHaveLength(1);
    await page.reload();
    await expect(page.getByLabel("Nama lomba")).toHaveValue(nama);
    await periksa(page);
  });

  test("redoing an old result from history uses that work and leaves the draft being edited alone", async ({ page }) => {
    await open(page);
    await pakaiContoh(page, /Draf penuh klaim tanpa bukti/);
    await page.getByRole("button", { name: "Lewati, nilai karya saja" }).click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(/Skor karya 25/);
    await page.getByRole("button", { name: "Sidang Juri" }).first().click();
    await page.getByRole("button", { name: "Mulai sidang baru" }).click();
    await page.getByLabel(/Teks karya/).fill("Draf baru saya yang belum pernah disidangkan.");
    await page.getByRole("button", { name: "Sidang Juri" }).first().click();
    await page.getByRole("button", { name: "Riwayat sidang" }).click();
    await page.getByRole("button", { name: "Lihat hasil" }).click();
    await page.getByRole("button", { name: "Ulangi dengan panel lain" }).click();
    await expect(page.locator(".sj-hearing .pill")).toHaveText(/Pertanyaan 1 dari/);
    const simpan = await page.evaluate(() => JSON.parse(localStorage.getItem("ata-demo-sidang") ?? "null"));
    expect(simpan.karya).toBe("Draf baru saya yang belum pernah disidangkan.");
    expect(simpan.sesi.karya).not.toBe(simpan.karya);
    expect(simpan.sesi.contohId).toBeTruthy();
    await page.getByRole("button", { name: "Akhiri" }).click();
    await page.getByRole("button", { name: "Lihat hasil" }).click();
    await page.getByRole("button", { name: "Ubah karya" }).click();
    await expect(page.getByLabel(/Teks karya/)).toHaveValue(simpan.sesi.karya);
  });

  // Voice answers (S56): the browser's own speech recognition, faked here because CI browsers have no microphone.
  const palsu = (galat: string | null) => {
    class Palsu {
      lang = ""; interimResults = false; continuous = false;
      onresult: ((e: unknown) => void) | null = null; onerror: ((e: unknown) => void) | null = null; onend: (() => void) | null = null;
      start() {
        setTimeout(() => {
          if (galat) { this.onerror?.({ error: galat }); this.onend?.(); return; }
          this.onresult?.({ results: [[{ transcript: "data survei 120 siswa menunjukkan 64 persen" }]] });
        }, 50);
      }
      // like a real browser: the last words arrive after stop(), just before onend
      stop() { setTimeout(() => { this.onresult?.({ results: [[{ transcript: "data survei 120 siswa menunjukkan 64 persen memilih kantin" }]] }); this.onend?.(); }, 50); }
    }
    Object.assign(window, { SpeechRecognition: Palsu, webkitSpeechRecognition: Palsu });
  };
  const keSidang = async (page: Page) => {
    await open(page);
    await pakaiContoh(page, /Panel surya mini/);
    await page.getByRole("button", { name: "Mulai tanya-jawab" }).click();
    await expect(page.locator(".sj-hearing .pill")).toHaveText("Pertanyaan 1 dari 8");
  };

  test("voice answer: transcript lands in the editable field, mode survives the next question", async ({ page }) => {
    await page.addInitScript(palsu, null);
    await keSidang(page);
    await expect(page.locator(".sj-voice")).toHaveCount(0);
    await page.getByLabel("Jawabanmu").fill("Karena");
    await page.getByRole("button", { name: "Pakai suara" }).click();
    const mic = page.locator(".sj-mic");
    await expect(mic).toHaveAttribute("aria-pressed", "false");
    await expect(page.locator(".sj-voice")).toContainText("oleh browsermu, bukan oleh Ata");
    await periksa(page);
    await mic.click();
    await expect(mic).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator(".sj-voice")).toHaveClass(/is-live/);
    const kolom = page.getByLabel("Transkrip jawabanmu");
    await expect(kolom).toHaveValue("Karena data survei 120 siswa menunjukkan 64 persen");
    // while dictating the field is read-only, so a correction cannot be overwritten by the next result
    await expect(kolom).not.toBeEditable();
    await expect(page.getByRole("button", { name: "Kirim jawaban" })).toBeDisabled();
    await mic.click();
    await expect(mic).toHaveAttribute("aria-pressed", "false");
    await expect(kolom).toHaveValue("Karena data survei 120 siswa menunjukkan 64 persen memilih kantin");
    await expect(kolom).toBeEditable();
    await kolom.fill(KUAT);
    await page.getByRole("button", { name: "Kirim jawaban" }).click();
    await expect(page.locator(".sj-hearing .pill")).toHaveText("Pertanyaan 2 dari 8");
    await expect(page.locator(".sj-mic")).toBeVisible();
    await page.getByRole("button", { name: "Ketik saja" }).click();
    await expect(page.locator(".sj-voice")).toHaveCount(0);
    await expect(page.getByLabel("Jawabanmu")).toBeVisible();
  });

  test("voice answer: no voice button where the browser has no speech recognition", async ({ page }) => {
    await page.addInitScript(() => { Object.assign(window, { SpeechRecognition: undefined, webkitSpeechRecognition: undefined }); });
    await keSidang(page);
    await expect(page.getByRole("button", { name: "Pakai suara" })).toHaveCount(0);
    await page.getByLabel("Jawabanmu").fill(KUAT);
    await page.getByRole("button", { name: "Kirim jawaban" }).click();
    await expect(page.locator(".sj-hearing .pill")).toHaveText("Pertanyaan 2 dari 8");
  });

  test("voice answer: denied microphone falls back to typing with a notice", async ({ page }) => {
    await page.addInitScript(palsu, "not-allowed");
    await keSidang(page);
    await page.getByRole("button", { name: "Pakai suara" }).click();
    await page.locator(".sj-mic").click();
    await expect(page.locator(".sj-answer .banner--warn")).toHaveText("Izin mikrofon ditolak. Jawab dengan mengetik.");
    await expect(page.locator(".sj-voice")).toHaveCount(0);
    await periksa(page);
    await page.getByLabel("Jawabanmu").fill(KUAT);
    await page.getByRole("button", { name: "Kirim jawaban" }).click();
    await expect(page.locator(".sj-hearing .pill")).toHaveText("Pertanyaan 2 dari 8");
  });
});
