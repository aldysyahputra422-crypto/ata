import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

// FR-AUTH-07: guardian consent for accounts under 18. The account API is stubbed and, like the server, owns the
// decision: onboarding and AI permissions answer 403 until the guardian has confirmed from their own link.
const features = { activeSlots: { status: "final", limit: 1 } };
const base = { slot_limits: { free: 1, pro: 3 }, config: { google: true, payments: false }, ai: { mode: "B", connections: 0, search_connections: 0 } };
const plan = { plan: "free", status: "free", sources: [], features };
const signedIn = { ...base, signed_in: true, plan, user: { id: "u1", email: "raka@example.com", display_name: "Raka Pratama", role: "user" } };
const KATEGORI = ["profil", "akademik", "lomba", "tugas", "progres", "evaluasi", "ingatan", "dokumen"];
const TAHUN_ANAK = new Date().getFullYear() - 16;
const LAHIR_ANAK = `${TAHUN_ANAK}-05-01`;
const LAHIR_DEWASA = `${TAHUN_ANAK - 10}-05-01`;
const TOKEN = "t".repeat(43);
const TOKEN_CABUT = "c".repeat(43);
const TOKEN_HAPUS = "h".repeat(43);
type Status = "none" | "pending" | "verified" | "declined" | "revoked" | "expired";
const butuhWali = { status: 403, json: { error: { code: "guardian_consent_required", message: "Perlu persetujuan orang tua/wali dulu." } } };

async function akun(page: Page, opts: { status?: Status; kirimEmail?: boolean; selesai?: boolean; hampir?: boolean; masuk?: boolean; hapus?: boolean; sisaKoreksi?: number } = {}) {
  const s = { status: opts.status ?? "none" as Status, kirim: [] as { url: string; body: unknown }[], revokedBy: null as string | null, koreksi: null as string | null, dewasa: false,
    versiDikirim: [] as (string | null)[], hapusOleh: (opts.hapus ? ["guardian"] : []) as ("guardian" | "student")[], versi: 1 };
  const profil: Record<string, unknown> = {
    display_name: "Raka", jenjang: "SMA/SMK", birth_date: LAHIR_ANAK, birth_year: TAHUN_ANAK, institution: "SMAN 1", major: null, timezone: null, interests: ["KTI"], targets: ["Beasiswa"],
    skills: [], goals_text: null, weekly_hours: opts.hampir ? null : 6, onboarding_done: opts.selesai ?? false, updated_at: "2026-11-23T00:00:01.000000+00:00",
  };
  // like the server: every change of the profile gives it a new version (updated_at)
  const naik = () => { s.versi += 1; profil.updated_at = `2026-11-23T00:00:${String(s.versi).padStart(2, "0")}.000000+00:00`; };
  const permintaanHapus = () => s.hapusOleh.map((requested_by) => ({ requested_by, status: "recorded", requested_at: "2026-11-29T03:00:00Z" }));
  const izin = Object.fromEntries(KATEGORI.map((k) => [k, false]));
  const adaWali = () => s.status !== "none";
  const consent = () => s.dewasa ? {
    status: "not_required", account_state: "not_required", required: false, delivery: "configured", birth_date: LAHIR_DEWASA,
    birth_date_known: true, corrections_left: 1, deletion_requests: permintaanHapus(), correction: null,
  } : ({
    status: s.status, account_state: s.status === "verified" ? "granted" : "pending", required: true,
    delivery: (opts.kirimEmail ?? true) ? "configured" : "not_configured", birth_date: LAHIR_ANAK, birth_date_known: true,
    corrections_left: opts.sisaKoreksi ?? 2, deletion_requests: permintaanHapus(),
    correction: s.koreksi ? { birth_date: s.koreksi, guardian_name: "Bu Sari", contact_masked: "s***@contoh.id", expires_at: "2026-11-26T03:00:00Z" } : null,
    guardian_name: adaWali() ? "Bu Sari" : null, contact_masked: adaWali() ? "s***@contoh.id" : null,
    version: adaWali() ? "2026-11-wali-1" : null, scope: adaWali() ? KATEGORI : [],
    expires_at: s.status === "pending" ? "2026-11-26T03:00:00Z" : null, verified_at: s.status === "verified" ? "2026-11-23T03:00:00Z" : null, revoked_by: s.revokedBy,
  });
  const keluar = { status: 401, json: { error: { code: "unauthenticated", message: "Masuk dulu untuk melanjutkan." } } };
  await page.route("**/api/v1/me", (route) => route.fulfill({ json: signedIn }));
  await page.route("**/api/v1/profile", (route) => {
    // the guardian's confirmation changed the profile on the server, not in this browser
    if (s.dewasa && profil.birth_date !== LAHIR_DEWASA) { profil.birth_date = LAHIR_DEWASA; naik(); }
    if (route.request().method() !== "GET") {
      const { if_updated_at: versi, ...ubah } = route.request().postDataJSON() as Record<string, unknown>;
      s.kirim.push({ url: "profile", body: ubah });
      s.versiDikirim.push(typeof versi === "string" ? versi : null);
      // like the server: a save made from an older profile is refused, and a birth date needs the marker
      if ((versi !== undefined && versi !== profil.updated_at) || ("birth_date" in ubah && ubah.birth_date !== profil.birth_date && versi === undefined)) {
        s.kirim.push({ url: "profile-basi", body: ubah });
        return route.fulfill({ status: 409, json: { error: { code: "stale_profile", message: "Profilmu sudah berubah sejak halaman ini dibuka. Muat ulang, lalu periksa lagi sebelum menyimpan." } } });
      }
      // like the server: under 18 to adult is not the account's own change
      if (!s.dewasa && typeof ubah.birth_date === "string" && ubah.birth_date <= LAHIR_DEWASA) {
        return route.fulfill({ status: 409, json: { error: { code: "guardian_verification_required", field: "birth_date", message: "Koreksi ini mengubah statusmu menjadi dewasa, jadi perlu dikonfirmasi orang tua/wali lewat email." } } });
      }
      Object.assign(profil, ubah);
      naik();
    }
    return route.fulfill({ json: { profile: profil } });
  });
  await page.route("**/api/v1/consent/deletion", (route) => {
    const batal = route.request().method() === "DELETE";
    s.kirim.push({ url: batal ? "hapus-batal" : "hapus-minta", body: null });
    s.hapusOleh = [...s.hapusOleh.filter((o) => o !== "student"), ...(batal ? [] : ["student" as const])];
    return route.fulfill({ json: { status: batal ? "cancelled" : "recorded", scheduled: false } });
  });
  await page.route("**/api/v1/consent/birth-date", (route) => {
    const hapus = route.request().method() === "DELETE";
    s.kirim.push({ url: hapus ? "koreksi-batal" : "koreksi", body: hapus ? null : route.request().postDataJSON() });
    if (hapus) { s.koreksi = null; return route.fulfill({ json: { status: "cancelled" } }); }
    if (!(opts.kirimEmail ?? true)) return route.fulfill({ status: 503, json: { error: { code: "delivery_not_configured", message: "Pengiriman email ke orang tua/wali belum dikonfigurasi." } } });
    s.koreksi = (route.request().postDataJSON() as { birth_date: string }).birth_date;
    return route.fulfill({ status: 202, json: { status: "pending" } });
  });
  await page.route("**/api/v1/profile/onboarding/complete", (route) => {
    s.kirim.push({ url: "complete", body: null });
    if (s.status !== "verified" && !s.dewasa) return route.fulfill(butuhWali);
    profil.onboarding_done = true;
    naik(); // like the server: finishing is a change of the profile
    return route.fulfill({ json: { done: true } });
  });
  await page.route("**/api/v1/permissions", (route) => {
    if (route.request().method() === "PATCH") {
      const b = route.request().postDataJSON() as { category: string; allowed: boolean };
      s.kirim.push({ url: "permissions", body: b });
      if (b.allowed && s.status !== "verified") return route.fulfill(butuhWali);
      izin[b.category] = b.allowed;
    }
    return route.fulfill({ json: { categories: izin, updated_at: null } });
  });
  await page.route("**/api/v1/consent", (route) => (opts.masuk === false ? route.fulfill(keluar) : route.fulfill({ json: { consent: consent() } })));
  await page.route("**/api/v1/consent/request", (route) => {
    s.kirim.push({ url: "request", body: route.request().postDataJSON() });
    if (!(opts.kirimEmail ?? true)) return route.fulfill({ status: 503, json: { error: { code: "delivery_not_configured", message: "Pengiriman email ke orang tua/wali belum dikonfigurasi." } } });
    s.status = "pending";
    return route.fulfill({ status: 202, json: { status: "pending" } });
  });
  await page.route("**/api/v1/consent/revoke", (route) => {
    s.kirim.push({ url: "revoke", body: null });
    const lama = s.status;
    s.status = lama === "verified" ? "revoked" : "none";
    s.revokedBy = lama === "verified" ? "user" : null;
    for (const k of KATEGORI) izin[k] = false;
    profil.onboarding_done = false;
    return route.fulfill({ json: { status: "revoked" } });
  });
  return s;
}

const tanpaGalat = (page: Page) => {
  const galat: string[] = [];
  page.on("pageerror", (e) => galat.push(e.message));
  page.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) galat.push(m.text()); });
  return galat;
};
const axe = async (page: Page) => expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
const muat = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);

test.describe("kenalan: an account under 18 needs its guardian", () => {
  test("cannot finish until the guardian has confirmed; asking sends one request and waits", async ({ page }) => {
    const galat = tanpaGalat(page);
    const s = await akun(page, { hampir: true });
    await page.goto("/kenalan");
    await page.getByRole("radio", { name: "5–7 jam" }).click();
    await page.getByRole("button", { name: "Selesai" }).click();

    await expect(page.getByRole("heading", { name: "Persetujuan orang tua/wali" })).toBeVisible();
    await expect(page.getByRole("heading", { name: /Selesai, Raka/ })).toHaveCount(0);
    await expect(page.getByRole("link", { name: "Mulai pakai Ata" })).toHaveCount(0);
    await expect(page.getByRole("checkbox")).toHaveCount(0);
    await axe(page);
    await muat(page);

    await page.locator("#kirimWali").click();
    await expect(page.locator("#galatWali")).toContainText("Isi nama");
    await page.getByLabel("Nama orang tua/wali").fill("Bu Sari");
    await page.getByLabel("Email orang tua/wali").fill("bukan email");
    await page.locator("#kirimWali").click();
    await expect(page.locator("#galatWali")).toContainText("alamat email");
    expect(s.kirim.filter((k) => k.url === "request")).toHaveLength(0);

    await page.getByLabel("Email orang tua/wali").fill("sari@contoh.id");
    await page.locator("#kirimWali").dblclick();
    await expect(page.locator('.wali[data-status="pending"]')).toContainText("Menunggu jawaban Bu Sari di s***@contoh.id");
    expect(s.kirim.filter((k) => k.url === "request")).toEqual([{ url: "request", body: { guardian_name: "Bu Sari", guardian_email: "sari@contoh.id" } }]);
    await expect(page.getByRole("button", { name: "Selesai" })).toHaveCount(0);
    await axe(page);

    // checking again changes nothing while the guardian has not answered
    await page.locator("#periksaWali").click();
    await expect(page.locator('.wali[data-status="pending"]')).toBeVisible();

    // a reload comes back to the waiting step, not to a finished onboarding
    await page.reload();
    await expect(page.locator('.wali[data-status="pending"]')).toBeVisible();

    // the guardian confirms elsewhere; only then does the server let onboarding finish
    s.status = "verified";
    await page.locator("#periksaWali").click();
    await expect(page.locator('.wali[data-status="verified"]')).toContainText("Disetujui wali");
    await page.getByRole("button", { name: "Selesai" }).click();
    await expect(page.getByRole("heading", { name: /Selesai, Raka/ })).toBeVisible();
    expect(s.kirim.filter((k) => k.url === "complete")).toHaveLength(2);
    expect(galat).toEqual([]);
  });

  test("once the guardian confirms an adult birth date, the consent step ends and the old date is not saved back", async ({ page }) => {
    const s = await akun(page, { status: "pending" });
    await page.goto("/kenalan");
    await expect(page.locator('.wali[data-status="pending"]')).toBeVisible();
    s.dewasa = true; // the guardian confirmed the correction elsewhere
    await page.locator("#periksaWali").click();
    await expect(page.getByRole("heading", { name: /Selesai, Raka/ })).toBeVisible();
    await expect(page.locator("#langkahWali")).toHaveCount(0);
    expect(s.kirim.filter((k) => k.url === "profile")).toEqual([]);
    // going back through the answers shows the confirmed date, not the one typed before
    await page.locator("#ulangOnboard").click();
    for (let n = 0; n < 2; n++) await page.getByRole("button", { name: "Lanjut" }).click();
    await expect(page.locator("#jawab")).toHaveValue(LAHIR_DEWASA);
  });

  test("a correction confirmed while the questions are still open goes back to them instead of finishing", async ({ page }) => {
    const s = await akun(page, { hampir: true });
    await page.goto("/kenalan");
    await expect(page.getByRole("radio", { name: "5–7 jam" })).toBeVisible();
    for (let n = 0; n < 4; n++) await page.locator("#kembali").click();
    await expect(page.locator("#jawab")).toHaveValue(LAHIR_ANAK);
    await page.locator("#jawab").fill(LAHIR_DEWASA);
    await page.getByRole("button", { name: "Lanjut" }).click();
    // the server refuses the date; the guardian step opens from the middle of the questions
    await expect(page.getByRole("heading", { name: "Persetujuan orang tua/wali" })).toBeVisible();
    s.dewasa = true; // the guardian confirmed the corrected date elsewhere
    await page.getByLabel("Nama orang tua/wali").fill("Bu Sari");
    await page.getByLabel("Email orang tua/wali").fill("sari@contoh.id");
    await page.locator("#kirimWali").click();
    // the open question comes back; nothing was finished on the student's behalf
    await expect(page.getByRole("radio", { name: "5–7 jam" })).toBeVisible();
    await expect(page.locator("#langkahWali")).toHaveCount(0);
    await expect(page.getByRole("heading", { name: /Selesai, Raka/ })).toHaveCount(0);
    expect(s.kirim.filter((k) => k.url === "complete")).toEqual([]);
    await page.getByRole("radio", { name: "5–7 jam" }).click();
    await page.getByRole("button", { name: "Selesai" }).click();
    await expect(page.getByRole("heading", { name: /Selesai, Raka/ })).toBeVisible();
    expect(s.kirim.filter((k) => k.url === "complete")).toHaveLength(1);
    expect(s.kirim.filter((k) => k.url === "profile" && (k.body as { birth_date?: string }).birth_date === LAHIR_ANAK)).toEqual([]);
  });

  test("the first edit right after finishing is saved: finishing gave the profile a new version and the screen reads it", async ({ page }) => {
    const s = await akun(page, { hampir: true, status: "verified" });
    await page.goto("/kenalan");
    await page.getByRole("radio", { name: "5–7 jam" }).click();
    await page.getByRole("button", { name: "Selesai" }).click();
    await expect(page.getByRole("heading", { name: /Selesai, Raka/ })).toBeVisible();
    await page.locator("#ulangOnboard").click();
    await page.locator("#jawab").fill("Raka B");
    await page.getByRole("button", { name: "Lanjut" }).click();
    await expect(page.getByText(/^Langkah 2 dari/)).toBeVisible();
    await expect(page.getByRole("heading", { name: /Selesai, Raka/ })).toHaveCount(0);
    expect(s.kirim.filter((k) => k.url === "profile-basi")).toEqual([]);
    expect(s.kirim.filter((k) => k.url === "profile").at(-1)?.body).toMatchObject({ display_name: "Raka B" });
  });

  test("answers saved elsewhere while the guardian step was open are the ones shown after finishing, not written over", async ({ page }) => {
    const s = await akun(page, { hampir: true });
    await page.goto("/kenalan");
    await page.getByRole("radio", { name: "5–7 jam" }).click();
    await page.getByRole("button", { name: "Selesai" }).click();
    await expect(page.getByRole("heading", { name: "Persetujuan orang tua/wali" })).toBeVisible();
    await page.getByLabel("Nama orang tua/wali").fill("Bu Sari");
    await page.getByLabel("Email orang tua/wali").fill("sari@contoh.id");
    await page.locator("#kirimWali").click();
    // meanwhile: the name is changed from Profil on another tab, and the guardian confirms
    await page.evaluate(async () => {
      const lama = await (await fetch("/api/v1/profile")).json();
      await fetch("/api/v1/profile", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ display_name: "Raka Baru", if_updated_at: lama.profile.updated_at }) });
    });
    await expect(page.locator("#periksaWali")).toBeVisible();
    s.status = "verified";
    await page.locator("#periksaWali").click();
    await page.locator("#lanjut").click();
    await expect(page.getByRole("heading", { name: /Selesai, Raka Baru/ })).toBeVisible();
    await page.locator("#ulangOnboard").click();
    await expect(page.locator("#jawab")).toHaveValue("Raka Baru");
  });

  test("a form filled before the guardian confirmed cannot save the old date: the server refuses it and the screen starts again from the server", async ({ page }) => {
    const s = await akun(page, { hampir: true });
    await page.goto("/kenalan");
    await expect(page.getByRole("radio", { name: "5–7 jam" })).toBeVisible();
    for (let n = 0; n < 4; n++) await page.locator("#kembali").click();
    await expect(page.locator("#jawab")).toHaveValue(LAHIR_ANAK);
    // the guardian confirms an adult date elsewhere while this step is open with the old one
    s.dewasa = true;
    await page.locator("#jawab").fill(`${TAHUN_ANAK}-06-02`);
    await page.getByRole("button", { name: "Lanjut" }).click();
    await expect(page.locator(".galat")).toContainText("Profilmu sudah berubah");
    // refused by the server (stale version), nothing saved, and the screen now holds the confirmed date
    expect(s.kirim.filter((k) => k.url === "profile-basi")).toEqual([{ url: "profile-basi", body: { birth_date: `${TAHUN_ANAK}-06-02` } }]);
    expect(s.versiDikirim).toEqual(["2026-11-23T00:00:01.000000+00:00"]);
    await expect(page.locator("#langkahWali")).toHaveCount(0);
    for (let n = 0; n < 4; n++) await page.locator("#kembali").click();
    await expect(page.locator("#jawab")).toHaveValue(LAHIR_DEWASA);
    // from here the account is an adult on the server: it finishes without a guardian step
    for (let n = 0; n < 4; n++) await page.getByRole("button", { name: "Lanjut" }).click();
    await page.getByRole("radio", { name: "5–7 jam" }).click();
    await page.getByRole("button", { name: "Selesai" }).click();
    await expect(page.getByRole("heading", { name: /Selesai, Raka/ })).toBeVisible();
    // the only request that ever carried another date is the one the server refused
    const tanggal = s.kirim.filter((k) => k.url === "profile").map((k) => (k.body as { birth_date?: string }).birth_date).filter((t) => t !== undefined && t !== LAHIR_DEWASA);
    expect(tanggal).toEqual([`${TAHUN_ANAK}-06-02`]);
    expect(s.kirim.filter((k) => k.url === "profile-basi")).toHaveLength(1);
  });

  test("says so when no email channel is wired, and offers no way around it", async ({ page }) => {
    const s = await akun(page, { hampir: true, kirimEmail: false });
    await page.goto("/kenalan");
    await page.getByRole("radio", { name: "5–7 jam" }).click();
    await page.getByRole("button", { name: "Selesai" }).click();
    await expect(page.locator("#waliBelumTersambung")).toContainText("Email ke wali belum dikonfigurasi");
    await expect(page.locator("#waliBelumTersambung")).toContainText("tidak ada email yang dianggap terkirim");
    await expect(page.locator("#waliBelumTersambung")).toContainText("tidak dianggap persetujuan");
    await expect(page.locator("#kirimWali")).toBeDisabled();
    await expect(page.getByLabel("Nama orang tua/wali")).toBeDisabled();
    await expect(page.getByRole("checkbox")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Selesai" })).toHaveCount(0);
    expect(s.kirim.filter((k) => k.url === "request")).toHaveLength(0);
    await axe(page);
    await muat(page);
  });

  test("a declined request is shown and can be asked again; dark theme passes axe", async ({ page }) => {
    await akun(page, { status: "declined" });
    await page.goto("/kenalan?tema=gelap");
    await expect(page.getByRole("heading", { name: "Persetujuan orang tua/wali" })).toBeVisible();
    await expect(page.locator(".wali[data-status]")).toContainText("Walimu menolak permintaan sebelumnya.");
    await expect(page.locator("#kirimWali")).toBeEnabled();
    await axe(page);
  });
});

test.describe("profil: AI permissions of an account under 18", () => {
  test("are locked without consent, and a forced request is refused by the server", async ({ page }) => {
    const galat = tanpaGalat(page);
    const s = await akun(page, { selesai: true });
    await page.goto("/profil");
    await expect(page.locator("#kartuWali")).toBeVisible();
    await expect(page.locator("#izinTerkunci")).toContainText("Izin terkunci sampai orang tua/walimu menyetujui");
    const saklar = page.getByRole("switch");
    await expect(saklar).toHaveCount(8);
    for (const el of await saklar.all()) { await expect(el).toBeDisabled(); await expect(el).not.toBeChecked(); }
    await axe(page);
    await muat(page);

    // a request forged past the disabled switch gets the server's 403
    const status = await page.evaluate(async () => (await fetch("/api/v1/permissions", {
      method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ category: "dokumen", allowed: true }),
    })).status);
    expect(status).toBe(403);
    await page.reload();
    await expect(page.getByRole("switch", { name: "Dokumen" })).not.toBeChecked();
    expect(s.kirim.filter((k) => k.url === "permissions")).toHaveLength(1);
    expect(galat).toEqual([]);
  });

  test("open after the guardian confirms; withdrawing turns every category off again", async ({ page }) => {
    const s = await akun(page, { selesai: true, status: "verified" });
    await page.goto("/profil");
    await expect(page.locator('#kartuWali .wali[data-status="verified"]')).toContainText("Bu Sari (s***@contoh.id)");
    await expect(page.locator("#izinTerkunci")).toHaveCount(0);
    await page.getByRole("switch", { name: "Tugas" }).click();
    await expect(page.getByRole("switch", { name: "Tugas" })).toBeChecked();
    await axe(page);

    await page.locator("#cabutWali").click();
    expect(s.kirim.filter((k) => k.url === "revoke")).toHaveLength(0);
    await page.locator("#yaCabutWali").click();
    await expect(page.locator('#kartuWali .wali[data-status="revoked"]')).toContainText("Persetujuan dicabut. Semua izin AI mati.");
    await expect(page.getByRole("switch", { name: "Tugas" })).not.toBeChecked();
    await expect(page.getByRole("switch", { name: "Tugas" })).toBeDisabled();
    await expect(page.locator("#izinTerkunci")).toBeVisible();
    expect(s.kirim.filter((k) => k.url === "revoke")).toHaveLength(1);
  });

  test("stay locked when the consent status cannot be read; no email channel is said plainly; dark theme passes axe", async ({ page }) => {
    await akun(page, { selesai: true, kirimEmail: false });
    await page.route("**/api/v1/consent", (route) => route.fulfill({ status: 503, json: { error: { code: "unavailable", message: "Layanan akun belum tersedia." } } }));
    await page.goto("/profil");
    await expect(page.locator("#izinTerkunci")).toContainText("Status persetujuan wali belum bisa dimuat");
    for (const el of await page.getByRole("switch").all()) await expect(el).toBeDisabled();

    await page.unrouteAll();
    await akun(page, { selesai: true, kirimEmail: false });
    await page.goto("/profil?tema=gelap");
    await expect(page.locator("#waliBelumTersambung")).toBeVisible();
    await expect(page.locator("#kirimWali")).toBeDisabled();
    // the correction form is honest about it too
    await page.locator("#bukaKoreksi").click();
    await expect(page.locator("#kirimKoreksi")).toBeDisabled();
    await axe(page);
  });

  test("birth date: a correction towards adult is not saved by the form; the guardian is asked by email instead", async ({ page }) => {
    const galat = tanpaGalat(page);
    const s = await akun(page, { selesai: false, status: "pending" });
    await page.goto("/profil");
    await expect(page.locator("#p-birth_date")).toHaveValue(LAHIR_ANAK);
    await page.locator("#p-birth_date").fill(LAHIR_DEWASA);
    await page.locator("#simpanProfil").click();
    await expect(page.locator("#galatProfil")).toContainText("perlu dikonfirmasi orang tua/wali");
    for (const el of await page.getByRole("switch").all()) await expect(el).toBeDisabled();

    await page.locator("#bukaKoreksi").click();
    await expect(page.locator("#koreksiLahir")).toContainText("Sisa koreksi: 2");
    await expect(page.locator("#koreksiLahir")).toContainText("Ata tidak memeriksa identitas");
    await page.locator("#kirimKoreksi").click();
    await expect(page.locator("#galatKoreksi")).toContainText("Isi tanggal lahir lengkap");
    await page.locator("#k-birth_date").fill(LAHIR_DEWASA);
    await page.locator("#k-guardian_name").fill("Bu Sari");
    await page.locator("#k-guardian_email").fill("sari@contoh.id");
    await axe(page);
    await muat(page);
    await page.locator("#kirimKoreksi").dblclick();
    await expect(page.locator("#koreksiLahir")).toContainText("menunggu konfirmasi Bu Sari");
    await expect(page.locator("#koreksiLahir")).toContainText("Tanggal lahirmu belum berubah");
    expect(s.kirim.filter((k) => k.url === "koreksi")).toEqual([{ url: "koreksi", body: { birth_date: LAHIR_DEWASA, guardian_name: "Bu Sari", guardian_email: "sari@contoh.id" } }]);
    // still pending: nothing unlocked by asking
    for (const el of await page.getByRole("switch").all()) await expect(el).toBeDisabled();
    await page.locator("#batalKoreksi").click();
    await expect(page.locator("#kirimKoreksi")).toBeVisible();
    await expect(page.locator("#batalKoreksi")).toHaveCount(0);
    expect(s.kirim.at(-1)?.url).toBe("koreksi-batal");
    expect(galat).toEqual([]);
  });

  test("Profil: the form that was open before the guardian's confirmation is refused by the server and reloads; the old date is never saved", async ({ page }) => {
    const galat = tanpaGalat(page);
    const s = await akun(page, { selesai: false, status: "pending" });
    await page.goto("/profil");
    await expect(page.locator("#p-birth_date")).toHaveValue(LAHIR_ANAK);
    await expect(page.locator("#kartuWali")).toBeVisible();
    for (const el of await page.getByRole("switch").all()) await expect(el).toBeDisabled();
    // the guardian confirms the adult date elsewhere; this form still shows the old one
    s.dewasa = true;
    await page.locator("#p-institution").fill("SMAN 3");
    await page.locator("#simpanProfil").click();
    await expect(page.getByText("Profilmu sudah berubah sejak halaman ini dibuka")).toBeVisible();
    expect(s.kirim.filter((k) => k.url === "profile-basi")).toHaveLength(1);
    // the page now shows what the server holds: the confirmed date, no guardian card, switches open
    await expect(page.locator("#p-birth_date")).toHaveValue(LAHIR_DEWASA);
    await expect(page.locator("#p-institution")).toHaveValue("SMAN 1");
    await expect(page.locator("#kartuWali")).toHaveCount(0);
    for (const el of await page.getByRole("switch").all()) await expect(el).toBeEnabled();
    // a save made from the fresh profile goes through, and no request ever carried the old date
    await page.locator("#p-institution").fill("SMAN 3");
    await page.locator("#simpanProfil").click();
    await expect(page.getByText("Profil tersimpan di akunmu.")).toBeVisible();
    expect(s.kirim.filter((k) => k.url === "profile").map((k) => k.body)).toEqual([{ institution: "SMAN 3" }, { institution: "SMAN 3" }]);
    expect(s.versiDikirim).toEqual(["2026-11-23T00:00:01.000000+00:00", "2026-11-23T00:00:02.000000+00:00"]);
    expect(galat).toEqual([]);
  });

  test("Profil: a deletion request is recorded and tracked without a date; the account can take its own back", async ({ page }) => {
    const galat = tanpaGalat(page);
    const s = await akun(page, { selesai: false, status: "declined" });
    await page.goto("/profil");
    await expect(page.locator("#hapusKosong")).toContainText("Belum ada permintaan penghapusan");
    await page.locator("#mintaHapus").click();
    await expect(page.locator('#daftarHapus li[data-oleh="student"]')).toContainText("permintaan tercatat, belum dijadwalkan");
    await expect(page.getByText("Permintaan penghapusan tercatat. Belum dijadwalkan.")).toBeVisible();
    await expect(page.locator("#permintaanHapus")).toContainText("Tidak ada tanggal penghapusan");
    await expect(page.locator("#permintaanHapus")).not.toContainText(/tujuh hari|7 hari|dijadwalkan dihapus/);
    // a refusal still blocks AI: nothing opened by asking
    for (const el of await page.getByRole("switch").all()) await expect(el).toBeDisabled();
    await page.mouse.move(0, 0); // off the buttons: axe reads resting colours, not a hover state
    await axe(page);
    await muat(page);
    await page.locator("#batalMintaHapus").click();
    await expect(page.locator("#hapusKosong")).toBeVisible();
    expect(s.kirim.filter((k) => k.url.startsWith("hapus-")).map((k) => k.url)).toEqual(["hapus-minta", "hapus-batal"]);
    expect(galat).toEqual([]);
  });

  test("Profil: after a deletion request, fields changed on another device are shown as saved there and are not written back", async ({ page }) => {
    const s = await akun(page, { selesai: false, status: "declined" });
    await page.goto("/profil");
    await expect(page.locator("#p-institution")).toHaveValue("SMAN 1");
    await page.locator("#p-major").fill("IPA");
    // another device saves a new school; this page still shows the old one
    await page.evaluate(async () => {
      const lama = await (await fetch("/api/v1/profile")).json();
      await fetch("/api/v1/profile", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ institution: "SMAN 9", if_updated_at: lama.profile.updated_at }) });
    });
    await page.locator("#mintaHapus").click();
    await expect(page.locator('#daftarHapus li[data-oleh="student"]')).toBeVisible();
    // the untouched field follows the server; the one being typed stays
    await expect(page.locator("#p-institution")).toHaveValue("SMAN 9");
    await expect(page.locator("#p-major")).toHaveValue("IPA");
    await page.locator("#simpanProfil").click();
    await expect(page.getByText("Profil tersimpan di akunmu.")).toBeVisible();
    expect(s.kirim.filter((k) => k.url === "profile").at(-1)?.body).toEqual({ major: "IPA" });
    expect(s.kirim.filter((k) => k.url === "profile-basi")).toEqual([]);
  });

  test("a guardian's refusal is shown with what happens to the data, and the correction limit is said", async ({ page }) => {
    await akun(page, { selesai: false, status: "declined", hapus: true, sisaKoreksi: 0 });
    await page.goto("/profil?tema=gelap");
    await expect(page.locator("#kartuWali")).toContainText("Walimu menolak permintaan sebelumnya");
    await expect(page.locator("#hapusDiminta")).toContainText("Walimu meminta akun ini dihapus");
    // FR-AUTH-07: recorded, not scheduled. No date of deletion is shown anywhere on the page.
    await expect(page.locator("#hapusDiminta")).toContainText("tercatat dan belum dijadwalkan");
    await expect(page.locator("#daftarHapus")).toContainText("Dari orang tua/walimu");
    await expect(page.locator("#daftarHapus")).toContainText("permintaan tercatat, belum dijadwalkan");
    await expect(page.locator("main")).not.toContainText(/dijadwalkan dihapus|tujuh hari|7 hari/);
    for (const el of await page.getByRole("switch").all()) await expect(el).toBeDisabled();
    await page.locator("#bukaKoreksi").click();
    await expect(page.locator("#koreksiLahir")).toContainText("Batas koreksi sudah habis");
    await expect(page.locator("#kirimKoreksi")).toBeDisabled();
    await axe(page);
    await muat(page);
  });
});

test.describe("guardian page", () => {
  const tautan = { kind: "confirm", student_name: "Raka", guardian_name: "Bu Sari", version: "2026-11-wali-1", scope: KATEGORI, expires_at: "2026-11-26T03:00:00Z", verified_at: null, birth_date: null };
  const TOKEN_KOREKSI = "k".repeat(43);
  async function wali(page: Page, opts: { lookup?: () => { status: number; json: unknown }; confirm?: () => { status: number; json: unknown } } = {}) {
    const kirim: { url: string; body: unknown }[] = [];
    let terpakai = false;
    let hapus: "recorded" | "cancelled" | null = null;
    const tidakBerlaku = { status: 404, json: { error: { code: "invalid_token", message: "Tautan ini tidak berlaku." } } };
    await page.route("**/api/v1/consent/guardian/lookup", (route) => {
      const b = route.request().postDataJSON() as { token: string };
      kirim.push({ url: "lookup", body: b });
      if (opts.lookup) return route.fulfill(opts.lookup());
      if (b.token === TOKEN_HAPUS) return route.fulfill({ json: { ...tautan, kind: "deletion", scope: [], version: null, deletion_request: hapus ? { status: hapus, requested_at: "2026-11-29T03:00:00Z" } : null } });
      if (b.token === TOKEN_CABUT) return route.fulfill({ json: { ...tautan, kind: "withdraw", expires_at: null, verified_at: "2026-11-23T03:00:00Z" } });
      if (b.token === TOKEN_KOREKSI && !terpakai) return route.fulfill({ json: { ...tautan, kind: "correction", scope: [], version: null, birth_date: "2000-05-01" } });
      return b.token === TOKEN && !terpakai ? route.fulfill({ json: tautan }) : route.fulfill(tidakBerlaku);
    });
    await page.route("**/api/v1/consent/guardian/confirm", (route) => {
      const b = route.request().postDataJSON() as { token: string; approve: boolean; request_deletion?: boolean };
      kirim.push({ url: "confirm", body: b });
      if (opts.confirm) return route.fulfill(opts.confirm());
      if (terpakai) return route.fulfill(tidakBerlaku);
      terpakai = true;
      if (b.token === TOKEN_KOREKSI) return route.fulfill({ json: { status: b.approve ? "corrected" : "declined" } });
      return route.fulfill({ json: b.approve ? { status: "verified", withdraw_token: TOKEN_CABUT } : { status: "declined", deletion_requested: b.request_deletion === true, deletion_token: TOKEN_HAPUS } });
    });
    await page.route("**/api/v1/consent/guardian/deletion", (route) => {
      const b = route.request().postDataJSON() as { token: string; action: "request" | "cancel" };
      kirim.push({ url: "deletion", body: b });
      hapus = b.action === "request" ? "recorded" : "cancelled";
      return route.fulfill({ json: { status: hapus, scheduled: false } });
    });
    await page.route("**/api/v1/consent/guardian/withdraw", (route) => {
      kirim.push({ url: "withdraw", body: route.request().postDataJSON() });
      return route.fulfill({ json: { status: "revoked" } });
    });
    return kirim;
  }

  test("the student's own session cannot open or answer a guardian link: the server says no and the page shows nothing to confirm", async ({ page }) => {
    const galat = tanpaGalat(page);
    const sendiri = { status: 403, json: { error: { code: "self_confirmation", message: "Tautan ini untuk orang tua/walimu. Kamu tidak bisa menjawabnya dari akunmu sendiri." } } };
    await wali(page, { lookup: () => sendiri });
    await page.goto("/wali/persetujuan#t=" + TOKEN);
    await expect(page.getByRole("heading", { name: "Tautan ini untuk orang tua/wali" })).toBeVisible();
    await expect(page.locator("#tautanSendiri")).toContainText("Kamu tidak bisa menjawabnya dari akunmu sendiri");
    await expect(page.locator("#setuju")).toHaveCount(0);
    await expect(page.locator("#tolak")).toHaveCount(0);
    await axe(page);
    await muat(page);
    // the refusal can also arrive at the answer itself (the session was opened after the page loaded)
    await page.unrouteAll();
    const kirim = await wali(page, { confirm: () => sendiri });
    await page.goto("/wali/persetujuan#c=" + TOKEN_CABUT);
    await page.goto("/wali/persetujuan#t=" + TOKEN);
    await page.locator("#namaWali").fill("Sari Wulandari");
    await page.locator("#sayaWali").check();
    await page.locator("#setuju").click();
    await expect(page.getByRole("heading", { name: "Tautan ini untuk orang tua/wali" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Persetujuan tercatat" })).toHaveCount(0);
    expect(kirim.filter((k) => k.url === "confirm")).toHaveLength(1);
    expect(galat).toEqual([]);
  });

  test("a guardian who refused without asking for deletion can ask later with their own link, see the status and take it back", async ({ page }) => {
    const galat = tanpaGalat(page);
    const kirim = await wali(page);
    await page.goto("/wali/persetujuan#t=" + TOKEN);
    await page.locator("#tolak").click();
    await page.locator("#yaTolak").click();
    await expect(page.locator("#infoHapus")).toContainText("tidak dihapus otomatis");
    await expect(page.locator("#tautanHapus")).toHaveValue(new RegExp("/wali/persetujuan#h=" + TOKEN_HAPUS + "$"));
    await axe(page);
    await muat(page);

    await page.goto("/wali/persetujuan#h=" + TOKEN_HAPUS);
    await expect(page.getByRole("heading", { name: "Penghapusan akun Raka" })).toBeVisible();
    await expect(page.locator("#statusHapus")).toContainText("Belum ada permintaan penghapusan");
    await expect(page.locator("#batasVerifikasi")).toContainText("Ata tidak memeriksa identitas Anda");
    await axe(page);
    await page.locator("#mintaHapus").dblclick();
    await expect(page.getByRole("heading", { name: "Permintaan penghapusan tercatat" })).toBeVisible();
    await expect(page.locator("#hasilHapus")).toContainText("belum dijadwalkan");
    await expect(page.locator("#hasilHapus")).not.toContainText(/tujuh hari|7 hari/);
    expect(kirim.filter((k) => k.url === "deletion")).toEqual([{ url: "deletion", body: { token: TOKEN_HAPUS, action: "request" } }]);

    // the same link shows the recorded request and takes it back
    await page.goto("/wali/persetujuan#c=" + TOKEN_CABUT);
    await page.goto("/wali/persetujuan#h=" + TOKEN_HAPUS);
    await expect(page.locator("#statusHapus")).toContainText("Permintaan penghapusan tercatat");
    await expect(page.locator("#statusHapus")).toContainText("belum dijadwalkan");
    await page.locator("#batalHapus").click();
    await expect(page.getByRole("heading", { name: "Permintaan penghapusan dibatalkan" })).toBeVisible();
    expect(kirim.at(-1)).toEqual({ url: "deletion", body: { token: TOKEN_HAPUS, action: "cancel" } });
    expect(galat).toEqual([]);
  });

  test("approval needs the guardian's name and statement, uses the link once, and hands over a withdrawal link", async ({ page }) => {
    const galat = tanpaGalat(page);
    const kirim = await wali(page);
    await page.goto("/wali/persetujuan#t=" + TOKEN);
    await expect(page.getByRole("heading", { name: "Persetujuan untuk Raka" })).toBeVisible();
    await expect(page.locator(".card li")).toHaveCount(8);
    // no claim that the link proves who the guardian is
    await expect(page.locator("#batasVerifikasi")).toContainText("Ata tidak memeriksa identitas Anda atau hubungan hukum Anda dengan Raka");
    await expect(page.getByRole("checkbox")).toHaveAccessibleName(/Saya menyatakan bahwa saya orang tua\/wali dari Raka/);
    await axe(page);
    await muat(page);

    await page.locator("#setuju").click();
    await expect(page.locator("#galatWali")).toContainText("Ketik nama lengkap");
    await page.getByLabel("Nama lengkap Anda").fill("Sari Wulandari");
    await page.locator("#setuju").click();
    await expect(page.locator("#galatWali")).toContainText("Centang pernyataan");
    expect(kirim.filter((k) => k.url === "confirm")).toHaveLength(0);

    await page.getByRole("checkbox").check();
    await page.locator("#setuju").dblclick();
    await expect(page.getByRole("heading", { name: "Persetujuan tercatat" })).toBeVisible();
    expect(kirim.filter((k) => k.url === "confirm")).toEqual([{ url: "confirm", body: { token: TOKEN, approve: true, verifier_name: "Sari Wulandari", is_guardian: true } }]);
    await expect(page.locator("#tautanCabut")).toHaveValue(new RegExp(`/wali/persetujuan#c=${TOKEN_CABUT}$`));
    // the used token is gone from the address bar
    expect(new URL(page.url()).hash).toBe("");
    await axe(page);

    // the same link no longer works
    await page.goto("/wali/persetujuan#t=" + TOKEN);
    await expect(page.getByRole("heading", { name: "Tautan tidak berlaku" })).toBeVisible();
    expect(galat).toEqual([]);
  });

  test("declining, withdrawing, and links that are missing, malformed or broken", async ({ page }) => {
    const kirim = await wali(page);
    await page.goto("/wali/persetujuan");
    await expect(page.getByRole("heading", { name: "Buka tautan dari email" })).toBeVisible();
    await page.goto("/wali/persetujuan#t=pendek");
    await expect(page.getByRole("heading", { name: "Buka tautan dari email" })).toBeVisible();
    expect(kirim).toHaveLength(0);

    await page.goto("/wali/persetujuan#t=" + TOKEN);
    await page.locator("#tolak").click();
    // refusing asks once more and offers, unticked, to have the child's account deleted
    await expect(page.getByRole("heading", { name: "Tolak permintaan Raka?" })).toBeVisible();
    await expect(page.locator("#hapusData")).not.toBeChecked();
    expect(kirim.filter((k) => k.url === "confirm")).toHaveLength(0);
    await axe(page);
    await page.locator("#yaTolak").click();
    await expect(page.getByRole("heading", { name: "Permintaan ditolak" })).toBeVisible();
    await expect(page.locator("#infoHapus")).toContainText("tidak dihapus otomatis");
    expect(kirim.at(-1)).toEqual({ url: "confirm", body: { token: TOKEN, approve: false, request_deletion: false } });

    await page.goto("/wali/persetujuan#c=" + TOKEN_CABUT);
    await expect(page.getByRole("heading", { name: "Cabut persetujuan untuk Raka?" })).toBeVisible();
    await axe(page);
    await page.locator("#cabut").click();
    await expect(page.getByRole("heading", { name: "Persetujuan dicabut" })).toBeVisible();
    expect(kirim.at(-1)).toEqual({ url: "withdraw", body: { token: TOKEN_CABUT } });

    await page.unrouteAll();
    const lagi = await wali(page);
    await page.goto("/wali/persetujuan#t=" + TOKEN);
    await page.locator("#tolak").click();
    await page.locator("#hapusData").check();
    await page.locator("#yaTolak").click();
    await expect(page.locator("#infoHapus")).toContainText("tercatat dan belum dijadwalkan");
    await expect(page.locator(".onboard")).not.toContainText(/tujuh hari|7 hari/);
    await expect(page.locator("#tautanHapus")).toHaveValue(new RegExp("#h=" + TOKEN_HAPUS + "$"));
    expect(lagi.at(-1)).toEqual({ url: "confirm", body: { token: TOKEN, approve: false, request_deletion: true } });

    await page.unrouteAll();
    let gagal = true;
    await wali(page, { lookup: () => (gagal ? { status: 503, json: { error: { code: "unavailable", message: "Layanan akun belum tersedia. Coba lagi nanti." } } } : { status: 200, json: tautan }) });
    await page.goto("/wali/persetujuan?tema=gelap#t=" + TOKEN);
    await expect(page.locator(".error")).toContainText("Tautan belum bisa diperiksa");
    gagal = false;
    await page.getByRole("button", { name: "Coba lagi" }).click();
    await expect(page.getByRole("heading", { name: "Persetujuan untuk Raka" })).toBeVisible();
    await axe(page);
  });

  test("a birth date correction changes nothing until the guardian states the date is right", async ({ page }) => {
    const galat = tanpaGalat(page);
    const kirim = await wali(page);
    await page.goto("/wali/persetujuan#t=" + TOKEN_KOREKSI);
    await expect(page.getByRole("heading", { name: "Konfirmasi tanggal lahir Raka" })).toBeVisible();
    await expect(page.locator(".lede")).toContainText("1 Mei 2000");
    await expect(page.locator("#batasVerifikasi")).toContainText("Ata tidak memeriksa identitas");
    await axe(page);
    await muat(page);
    await page.locator("#setuju").click();
    await expect(page.locator("#galatWali")).toContainText("Ketik nama lengkap");
    await page.getByLabel("Nama lengkap Anda").fill("Sari Wulandari");
    await page.locator("#setuju").click();
    await expect(page.locator("#galatWali")).toContainText("Centang pernyataan");
    expect(kirim.filter((k) => k.url === "confirm")).toHaveLength(0);
    await page.getByRole("checkbox").check();
    await page.locator("#setuju").dblclick();
    await expect(page.getByRole("heading", { name: "Tanggal lahir dikoreksi" })).toBeVisible();
    expect(kirim.filter((k) => k.url === "confirm")).toEqual([{ url: "confirm", body: { token: TOKEN_KOREKSI, approve: true, verifier_name: "Sari Wulandari", is_guardian: true } }]);
    expect(new URL(page.url()).hash).toBe("");

    await page.unrouteAll();
    const lagi = await wali(page);
    await page.goto("/wali/persetujuan?tema=gelap#t=" + TOKEN_KOREKSI);
    await axe(page);
    await page.locator("#tolak").click();
    await expect(page.getByRole("heading", { name: "Permintaan ditolak" })).toBeVisible();
    await expect(page.locator(".lede")).toContainText("tidak diubah");
    expect(lagi.at(-1)).toEqual({ url: "confirm", body: { token: TOKEN_KOREKSI, approve: false } });
    expect(galat).toEqual([]);
  });
});
