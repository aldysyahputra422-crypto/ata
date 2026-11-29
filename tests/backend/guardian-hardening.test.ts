import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

// FR-AUTH-07 hardening (migration 0010). Local database integration: the real route handlers and the real SQL of
// migrations 0001-0010 in PGlite. Only the Supabase clients are replaced, by ones that call the same functions
// as the signed-in account (role authenticated) or as the server (role service_role). No remote project.
vi.mock("server-only", () => ({}));
const { current } = vi.hoisted(() => ({ current: { user: null as string | null, calls: [] as string[] } }));
const migrations = new URL("../../supabase/migrations/", import.meta.url);
const db = new PGlite();
const a = "aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa";
const b = "bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbb000b";
const sessions: Record<string, string> = { [a]: "aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaa0001", [b]: "bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbb0002" };

async function as(userId: string) {
  await db.exec("reset role");
  await db.query("select set_config('request.jwt.claims', $1, false)", [JSON.stringify({ sub: userId, session_id: sessions[userId] })]);
  await db.exec("set role authenticated");
}
const superuser = () => db.exec("reset role");
const server = async () => { await db.exec("reset role"); await db.exec("set role service_role"); };
type Result = Record<string, unknown> & { error?: string };
const call = async (sql: string, params: unknown[] = []) => (await db.query<{ r: Result }>(`select ${sql} as r`, params)).rows[0].r;
const rows = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) => { await superuser(); return (await db.query<T>(sql, params)).rows; };

async function rpc(name: string, args: Record<string, unknown> = {}) {
  const keys = Object.keys(args);
  const values = keys.map((k) => (args[k] !== null && typeof args[k] === "object" ? JSON.stringify(args[k]) : args[k]));
  try {
    return { data: await call(`public.${name}(${keys.map((k, i) => `${k} => $${i + 1}`).join(", ")})`, values), error: null };
  } catch (error) {
    return { data: null, error: { code: /authentication required|permission denied/.test(String(error)) ? "42501" : "x", message: String(error) } };
  }
}
/** What the browser's session reaches: the account's own role, nothing else. */
const client = {
  auth: { getUser: async () => ({ data: { user: current.user ? { id: current.user, is_anonymous: false } : null }, error: null }) },
  async rpc(name: string, args: Record<string, unknown> = {}) {
    current.calls.push(name);
    if (!current.user) return { data: null, error: { code: "42501" } };
    await as(current.user);
    return rpc(name, args);
  },
};
/** The server's own client (service role), used by the guardian routes only. */
const admin = { async rpc(name: string, args: Record<string, unknown> = {}) { await server(); return rpc(name, args); } };
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => client }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => admin }));

import { PATCH as patchProfile } from "@/app/api/v1/profile/route";
import { POST as guardianConfirm } from "@/app/api/v1/consent/guardian/confirm/route";
import { POST as guardianLookup } from "@/app/api/v1/consent/guardian/lookup/route";
import { POST as guardianDeletion } from "@/app/api/v1/consent/guardian/deletion/route";
import { DELETE as cancelDeletion, POST as requestDeletion } from "@/app/api/v1/consent/deletion/route";
import { canProcessAi } from "@/lib/account/ai-gate";

const origin = "https://ata.example";
const send = (method: string, path: string, body?: unknown) => new Request(origin + path, {
  method, headers: { origin, "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body),
});
const sha = (text: string) => createHash("sha256").update(text).digest("hex");
/** A link token in the shape the routes accept (43 url-safe characters). */
const tok = (name: string) => createHash("sha256").update(name).digest("base64url");

/** Today's date in a timezone, moved back by whole years and forward by days. */
const today = (zone = "Asia/Jakarta") => new Intl.DateTimeFormat("en-CA", { timeZone: zone }).format(new Date());
function born(years: number, days = 0, zone = "Asia/Jakarta") {
  const d = new Date(`${today(zone)}T00:00:00Z`);
  d.setUTCFullYear(d.getUTCFullYear() - years);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
const MINOR = born(16);
const ADULT = born(21);
const WEST = "Etc/GMT+12"; // UTC-12: the last place to reach a date
const EAST = "Pacific/Kiritimati"; // UTC+14: the first

const version = async (user: string) => (await rows<{ v: string }>("select to_jsonb(updated_at) #>> '{}' as v from public.profiles where user_id = $1", [user]))[0].v;
const stored = async (user: string) => (await rows<{ birth_date: string | null; timezone: string | null }>("select birth_date::text, timezone from public.profiles where user_id = $1", [user]))[0];
/** PATCH /api/v1/profile as the signed-in browser; `seen` is the version marker the client sends (default: the current one). */
async function patch(user: string, body: Record<string, unknown>, seen?: string | null) {
  const marker = seen === undefined ? await version(user) : seen;
  current.user = user;
  const response = await patchProfile(send("PATCH", "/api/v1/profile", marker === null ? body : { ...body, if_updated_at: marker }));
  return { status: response.status, body: (await response.json()) as { error?: { code: string; field?: string }; profile?: Record<string, unknown> } };
}
/** Puts the account in a known state without going through the rules under test. */
async function seed(user: string, birth_date: string, timezone: string | null = null) {
  await superuser();
  await db.query("update public.profiles set display_name = 'Raka', jenjang = 'SMA/SMK', birth_date = $2, birth_year = extract(year from $2::date), timezone = $3, updated_at = clock_timestamp() where user_id = $1", [user, birth_date, timezone]);
}
const status = async (user: string) => { await as(user); return call("public.guardian_consent_status()"); };
const gate = async (user: string, category = "profil") => { current.user = user; return canProcessAi(user, category as never); };

/** The server's part of a consent request: the link is sent to `contact`. */
async function request(user: string, name: string, contact = "wali@contoh.id") {
  await server();
  const made = await call("public.create_guardian_consent_request($1, $2, $3, $4, $5, $6)", [user, "Bu Sari", sha(contact), "w***@contoh.id", sha(tok(name)), "v1"]);
  if (made.id) await call("public.record_guardian_consent_delivery($1, true, 'ref-1')", [made.id]);
  return made;
}
async function correction(user: string, date: string, name: string, contact = "wali@contoh.id") {
  await server();
  const made = await call("public.create_birth_date_correction($1, $2, $3, $4, $5, $6)", [user, date, "Bu Sari", sha(contact), "w***@contoh.id", sha(tok(name))]);
  if (made.id) await call("public.record_birth_date_correction_delivery($1, true, 'ref-2')", [made.id]);
  return made;
}
/** The guardian's browser (signed out unless `actor` says which account is signed in on it) answers a link. */
async function answer(name: string, approve: boolean, actor: string | null = null, extra: Record<string, unknown> = {}) {
  current.user = actor;
  const response = await guardianConfirm(send("POST", "/api/v1/consent/guardian/confirm",
    approve ? { token: tok(name), approve: true, verifier_name: "Sari Wulandari", is_guardian: true } : { token: tok(name), approve: false, ...extra }));
  return { status: response.status, body: (await response.json()) as Record<string, unknown> & { error?: { code: string } } };
}
async function lookup(name: string, actor: string | null = null) {
  current.user = actor;
  const response = await guardianLookup(send("POST", "/api/v1/consent/guardian/lookup", { token: tok(name) }));
  return { status: response.status, body: (await response.json()) as Record<string, unknown> & { error?: { code: string } } };
}
const boot = `
  create role anon; create role authenticated; create role service_role bypassrls;
  create schema auth; grant usage on schema auth to anon, authenticated, service_role;
  create table auth.users (id uuid primary key);
  create table auth.sessions (id uuid primary key, user_id uuid not null references auth.users (id) on delete cascade, not_after timestamptz);
  create function auth.jwt() returns jsonb language sql stable as $$ select current_setting('request.jwt.claims', true)::jsonb $$;
  create function auth.uid() returns uuid language sql stable as $$ select (auth.jwt() ->> 'sub')::uuid $$;`;
const files = readdirSync(migrations).filter((name) => name.endsWith(".sql")).sort();
const sql = (file: string) => readFileSync(new URL(file, migrations), "utf8");

describe("0010 guardian hardening (FR-AUTH-07): routes on the real SQL in PGlite", () => {
  beforeAll(async () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://auth.example");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "test-publishable");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "test-service");
    vi.stubEnv("APP_ORIGIN", origin);
    await db.exec(boot);
    for (const file of files) await db.exec(sql(file));
    await db.query("insert into auth.users (id) values ($1), ($2)", [a, b]);
    await db.query("insert into auth.sessions values ($1, $2, null), ($3, $4, null)", [sessions[a], a, sessions[b], b]);
  }, 30000);

  beforeEach(async () => {
    await superuser();
    await db.exec(`
      delete from public.account_deletion_requests; delete from public.guardian_consents; delete from public.birth_date_corrections;
      delete from public.profiles; delete from public.ai_permissions; delete from public.audit_log;
      insert into public.profiles (user_id) select id from auth.users;
      insert into public.ai_permissions (user_id) select id from auth.users;
    `);
    current.user = a;
    current.calls = [];
  });

  afterAll(async () => { await db.close(); });

  // ---- 1A ---------------------------------------------------------------------------------------------------
  describe("1A: the 18th birthday, timezones, and both in one request", () => {
    for (const zone of ["Asia/Jakarta", EAST, WEST]) {
      it(`decides by today's date in the account's timezone: day before, on, and day after the 18th birthday (${zone})`, async () => {
        const cases = [
          { name: "birthday tomorrow", date: born(18, 1, zone), adult: false },
          { name: "birthday today", date: born(18, 0, zone), adult: true },
          { name: "birthday yesterday", date: born(18, -1, zone), adult: true },
        ];
        for (const c of cases) {
          await seed(a, born(16, 0, zone), zone);
          const saved = await patch(a, { birth_date: c.date });
          if (c.adult) {
            // a minor cannot make itself an adult: the guardian's correction link is the only way
            expect(saved, c.name).toEqual({ status: 409, body: { error: expect.objectContaining({ code: "guardian_verification_required", field: "birth_date" }) } });
            expect((await stored(a)).birth_date, c.name).toBe(born(16, 0, zone));
          } else {
            expect(saved.status, c.name).toBe(200);
            expect((await stored(a)).birth_date, c.name).toBe(c.date);
          }
          expect(await status(a), c.name).toMatchObject({ required: true, account_state: "pending" });
          await superuser();
          await db.query("update public.profiles set birth_date_corrections = 0 where user_id = $1", [a]);
        }
      });
    }

    it("refuses a timezone further ahead that would bring the 18th birthday forward, alone or with a new date", async () => {
      // 18 tomorrow in UTC-12; in UTC+14 that date has already come
      const eve = born(18, 1, WEST);
      await seed(a, eve, WEST);
      const refused = { status: 409, body: { error: expect.objectContaining({ code: "guardian_verification_required", field: "timezone" }) } };
      expect(await patch(a, { timezone: EAST })).toEqual(refused);
      expect(await patch(a, { timezone: `  ${EAST} ` })).toEqual(refused);
      expect(await patch(a, { display_name: "Lain", timezone: EAST })).toEqual(refused);
      // date and timezone in one request: the age is taken in the timezone the request would leave behind
      await seed(a, born(16, 0, WEST), WEST);
      expect(await patch(a, { birth_date: eve, timezone: EAST })).toEqual(refused);
      expect(await patch(a, { birth_date: born(18, 0, WEST), timezone: EAST })).toEqual(
        { status: 409, body: { error: expect.objectContaining({ code: "guardian_verification_required", field: "birth_date" }) } });
      // nothing of a refused request was saved, and each refusal is audited
      expect(await stored(a)).toEqual({ birth_date: born(16, 0, WEST), timezone: WEST });
      expect(await rows("select action, count(*)::int as n from public.audit_log where action like '%refused' group by action order by action")).toEqual([
        { action: "birth_date_change_refused", n: 1 }, { action: "timezone_change_refused", n: 4 },
      ]);
      expect(await status(a)).toMatchObject({ required: true, account_state: "pending" });
      expect(await gate(a)).toEqual({ allowed: false, reason: "guardian_consent_required" });
    });

    it("lets a timezone further behind through, and an account that is a minor again there loses AI access at once", async () => {
      // a minor moving back stays a minor: allowed, still pending
      await seed(a, born(18, 1, EAST), EAST);
      expect((await patch(a, { timezone: WEST })).status).toBe(200);
      expect(await status(a)).toMatchObject({ required: true, account_state: "pending" });
      // 18 today in UTC+14 (adult, a category on); in UTC-12 the birthday has not come yet
      await seed(b, born(18, 0, EAST), EAST);
      await as(b);
      expect(await call("public.set_ai_permission('profil', true)")).toMatchObject({ changed: true });
      expect(await gate(b)).toEqual({ allowed: true });
      expect((await patch(b, { timezone: WEST })).status).toBe(200);
      expect(await status(b)).toMatchObject({ required: true, account_state: "pending" });
      expect(await gate(b)).toEqual({ allowed: false, reason: "guardian_consent_required" });
      // and a date sent with the timezone that keeps the account under 18 there is the account's own correction
      await seed(a, born(16, 0, EAST), EAST);
      expect((await patch(a, { birth_date: born(18, 1, WEST), timezone: WEST })).status).toBe(200);
      expect(await status(a)).toMatchObject({ required: true, account_state: "pending" });
    });

    it("takes nothing about age from the client: extra fields, a bare year or a claimed status change nothing", async () => {
      await seed(a, MINOR);
      for (const body of [
        { birth_date: ADULT, is_adult: true }, { birth_date: ADULT, age: 21 }, { birth_date: ADULT, account_state: "not_required" },
        { birth_year: 1990 }, { birth_date: ADULT, birth_year: 1990 }, { birth_date: ADULT, onboarding_done: true }, { birth_date: ADULT, user_id: b },
      ]) expect((await patch(a, body)).status, JSON.stringify(body)).toBe(422);
      // the same change sent straight to the database, past the route and its validation
      await as(a);
      const seen = await version(a);
      await as(a);
      for (const body of [{ birth_date: ADULT, if_updated_at: seen }, { birth_date: born(18), if_updated_at: seen, timezone: "Asia/Jakarta" }]) {
        expect(await call("public.update_profile($1::jsonb)", [JSON.stringify(body)])).toEqual({ error: "guardian_verification_required", field: "birth_date" });
      }
      expect(await call("public.update_profile($1::jsonb)", [JSON.stringify({ birth_year: 1990 })])).toEqual({ error: "validation", field: "birth_year" });
      await expect(db.query("update public.profiles set birth_date = $1 where user_id = $2", [ADULT, a])).rejects.toThrow(/permission denied/);
      expect((await stored(a)).birth_date).toBe(MINOR);
      expect(await gate(a)).toEqual({ allowed: false, reason: "guardian_consent_required" });
    });
  });

  // ---- 1B ---------------------------------------------------------------------------------------------------
  describe("1B: a verified consent ends every earlier birth date correction link", () => {
    it("refuses the old correction link after the same guardian verifies a consent", async () => {
      await seed(a, MINOR);
      expect(await correction(a, ADULT, "kor-1")).toMatchObject({ id: expect.any(String) });
      await request(a, "tok-1"); // same inbox as the correction
      expect((await lookup("kor-1")).body).toMatchObject({ kind: "correction" });
      expect((await answer("tok-1", true)).body).toMatchObject({ status: "verified" });
      expect((await lookup("kor-1")).status).toBe(404);
      expect(await answer("kor-1", true)).toMatchObject({ status: 404, body: { error: { code: "invalid_token" } } });
      expect(await rows("select status, token_hash from public.birth_date_corrections")).toEqual([{ status: "superseded", token_hash: null }]);
      expect((await stored(a)).birth_date).toBe(MINOR);
      expect(await status(a)).toMatchObject({ required: true, account_state: "granted", correction: null });
    });

    it("refuses the old correction link after another guardian verifies a consent", async () => {
      await seed(a, MINOR);
      await correction(a, ADULT, "kor-1", "lama@contoh.id");
      await request(a, "tok-1", "baru@contoh.id");
      expect((await answer("tok-1", true)).body).toMatchObject({ status: "verified" });
      expect((await answer("kor-1", true)).status).toBe(404);
      expect((await stored(a)).birth_date).toBe(MINOR);
    });

    it("refuses a used token again (replay), for a consent and for a correction", async () => {
      await seed(a, MINOR);
      await request(a, "tok-1");
      expect((await answer("tok-1", true)).status).toBe(200);
      expect(await answer("tok-1", true)).toMatchObject({ status: 404, body: { error: { code: "invalid_token" } } });
      expect((await answer("tok-1", false)).status).toBe(404);
      await correction(a, ADULT, "kor-1");
      expect((await answer("kor-1", true)).body).toEqual({ status: "corrected" });
      expect(await answer("kor-1", true)).toMatchObject({ status: 404, body: { error: { code: "invalid_token" } } });
      expect((await answer("kor-1", false)).status).toBe(404);
      // one application, one verification: the replays changed and recorded nothing
      expect(await rows("select action, count(*)::int as n from public.audit_log where action in ('birth_date_corrected', 'guardian_consent_verified') group by action order by action")).toEqual([
        { action: "birth_date_corrected", n: 1 }, { action: "guardian_consent_verified", n: 1 },
      ]);
    });

    it("refuses an expired token, for a consent and for a correction", async () => {
      await seed(a, MINOR);
      await correction(a, ADULT, "kor-1");
      await request(a, "tok-1");
      await superuser();
      await db.exec("update public.birth_date_corrections set token_expires_at = now() - interval '1 second'; update public.guardian_consents set token_expires_at = now() - interval '1 second'");
      for (const name of ["kor-1", "tok-1"]) {
        expect((await lookup(name)).status, name).toBe(404);
        expect((await answer(name, true)).status, name).toBe(404);
      }
      expect((await stored(a)).birth_date).toBe(MINOR);
      expect(await status(a)).toMatchObject({ status: "expired", account_state: "pending" });
    });
  });

  // ---- 1C ---------------------------------------------------------------------------------------------------
  describe("1C: after the guardian confirms an adult birth date, only the database's state counts", () => {
    it("refuses the form that was open before: the old date cannot be saved back with the old version", async () => {
      await seed(a, MINOR);
      const before = await version(a); // what the open form was read from
      await correction(a, ADULT, "kor-1");
      expect((await answer("kor-1", true)).body).toEqual({ status: "corrected" });
      // the account is where the guardian's confirmation put it
      expect(await status(a)).toMatchObject({ required: false, status: "not_required", account_state: "not_required", birth_date: ADULT, correction: null });
      // the old form saves its old date, then any other field: both refused, nothing changes
      expect(await patch(a, { birth_date: MINOR }, before)).toEqual({ status: 409, body: { error: expect.objectContaining({ code: "stale_profile" }) } });
      expect(await patch(a, { display_name: "Lama", birth_date: MINOR }, before)).toMatchObject({ status: 409, body: { error: { code: "stale_profile" } } });
      expect(await patch(a, { display_name: "Lama" }, before)).toMatchObject({ status: 409, body: { error: { code: "stale_profile" } } });
      expect(await rows("select birth_date::text, display_name from public.profiles where user_id = $1", [a])).toEqual([{ birth_date: ADULT, display_name: "Raka" }]);
      expect(await rows("select count(*)::int as n from public.audit_log where action = 'profile_update_stale'")).toEqual([{ n: 3 }]);
      // a request made from the profile as it is now is accepted
      expect((await patch(a, { display_name: "Baru" })).status).toBe(200);
    });

    it("never changes a birth date without the version marker, and rejects a marker that is not one", async () => {
      await seed(a, MINOR);
      expect(await patch(a, { birth_date: born(15) }, null)).toMatchObject({ status: 409, body: { error: { code: "version_required", field: "birth_date" } } });
      expect((await patch(a, { birth_date: born(15) }, "kemarin")).status).toBe(422);
      expect((await patch(a, { if_updated_at: await version(a) }, null)).status).toBe(422); // a marker alone is not a change
      // another account's version is not this account's
      await seed(b, MINOR);
      expect(await patch(a, { birth_date: born(15) }, await version(b))).toMatchObject({ status: 409, body: { error: { code: "stale_profile" } } });
      // past the route: the database gives the same answers
      await as(a);
      expect(await call("public.update_profile($1::jsonb)", [JSON.stringify({ birth_date: born(15) })])).toEqual({ error: "version_required", field: "birth_date" });
      expect(await call("public.update_profile($1::jsonb)", [JSON.stringify({ birth_date: born(15), if_updated_at: 5 })])).toEqual({ error: "validation", field: "if_updated_at" });
      expect(await call("public.update_profile($1::jsonb)", [JSON.stringify({ birth_date: born(15), if_updated_at: "bukan waktu" })])).toEqual({ error: "validation", field: "if_updated_at" });
      expect((await stored(a)).birth_date).toBe(MINOR);
      // the same date again is no change and needs no marker; other fields still save without one
      expect((await patch(a, { birth_date: MINOR, display_name: "Raka" }, null)).status).toBe(200);
      expect((await patch(a, { institution: "SMAN 1" }, null)).status).toBe(200);
    });

    it("the AI gate asks the database on every call: it follows the correction, and a later change, at once", async () => {
      await seed(a, MINOR);
      expect(await gate(a)).toEqual({ allowed: false, reason: "guardian_consent_required" });
      await correction(a, ADULT, "kor-1");
      await answer("kor-1", true);
      expect(await gate(a)).toEqual({ allowed: false, reason: "permission_off" }); // adult now; the category is still off
      await as(a);
      expect(await call("public.set_ai_permission('profil', true)")).toMatchObject({ changed: true });
      expect(await gate(a)).toEqual({ allowed: true });
      // the stored date changes behind the application's back: the very next call sees it
      await seed(a, MINOR);
      expect(await gate(a)).toEqual({ allowed: false, reason: "guardian_consent_required" });
      current.calls = [];
      await gate(a); await gate(a); await gate(a);
      expect(current.calls).toEqual(["can_process_ai", "can_process_ai", "can_process_ai"]);
    });
  });

  // ---- 2 ----------------------------------------------------------------------------------------------------
  describe("2: the guardian's answer comes from a separate path, never from the student's own session", () => {
    it("refuses the account's own session on every guardian link it holds, and keeps the link for the guardian", async () => {
      await seed(a, MINOR);
      await request(a, "tok-1");
      const own = { status: 403, body: { error: expect.objectContaining({ code: "self_confirmation" }) } };
      expect(await lookup("tok-1", a)).toEqual(own);
      expect(await answer("tok-1", true, a)).toEqual(own);
      expect(await answer("tok-1", false, a)).toEqual(own);
      expect(await status(a)).toMatchObject({ status: "pending", account_state: "pending" });
      expect(await gate(a)).toEqual({ allowed: false, reason: "guardian_consent_required" });
      // a correction link is the guardian's too
      await correction(a, ADULT, "kor-1");
      expect(await lookup("kor-1", a)).toEqual(own);
      expect(await answer("kor-1", true, a)).toEqual(own);
      expect((await stored(a)).birth_date).toBe(MINOR);
      expect(await rows("select actor_id, target_type, count(*)::int as n from public.audit_log where action = 'guardian_self_confirmation_refused' group by 1, 2 order by 2")).toEqual([
        { actor_id: a, target_type: "birth_date_correction", n: 1 }, { actor_id: a, target_type: "guardian_consent", n: 2 },
      ]);
      // the database refuses it without the route as well
      await server();
      expect(await call("public.confirm_guardian_consent($1, true, 'Sari Wulandari', $2, false, null, $3)", [sha(tok("tok-1")), sha("cabut"), a])).toEqual({ error: "self_confirmation" });
      expect(await call("public.confirm_birth_date_correction($1, true, 'Sari Wulandari', $2)", [sha(tok("kor-1")), a])).toEqual({ error: "self_confirmation" });
      // the account cannot reach the functions itself, with or without a token
      await as(a);
      await expect(db.query("select public.confirm_guardian_consent($1, true, 'Sari', $2)", [sha(tok("tok-1")), sha("cabut")])).rejects.toThrow(/permission denied/);
      await expect(db.query("select public.guardian_account_deletion($1)", [sha(tok("tok-1"))])).rejects.toThrow(/permission denied/);
      // the guardian, in a browser where that account is not signed in, still can
      expect((await answer("tok-1", true)).body).toMatchObject({ status: "verified" });
      expect(await status(a)).toMatchObject({ status: "verified", account_state: "granted" });
    });

    it("writes the inbox (hash and masked), the method, the statement and the time into the audit trail", async () => {
      await seed(a, MINOR);
      await request(a, "tok-1");
      await answer("tok-1", true);
      const [verified] = await rows<{ at: string; meta: Record<string, unknown> }>("select at, meta from public.audit_log where action = 'guardian_consent_verified'");
      expect(verified.meta).toEqual({ version: "v1", method: "guardian_email_link", declaration: "parent_or_legal_guardian", contact_hash: sha("wali@contoh.id"), contact_masked: "w***@contoh.id" });
      expect(new Date(verified.at).getTime()).toBeGreaterThan(Date.now() - 60e3);
      expect(await rows("select verifier_name, verifier_declaration, verification_method, verified_at is not null as timed, version, cardinality(scope) as scope from public.guardian_consents")).toEqual([
        { verifier_name: "Sari Wulandari", verifier_declaration: "parent_or_legal_guardian", verification_method: "guardian_email_link", timed: true, version: "v1", scope: 8 },
      ]);
      await seed(b, MINOR);
      await request(b, "tok-b");
      await answer("tok-b", false);
      expect((await rows<{ meta: Record<string, unknown> }>("select meta from public.audit_log where action = 'guardian_consent_declined'"))[0].meta)
        .toEqual({ version: "v1", method: "guardian_email_link", contact_hash: sha("wali@contoh.id"), contact_masked: "w***@contoh.id" });
      await correction(b, ADULT, "kor-b");
      await answer("kor-b", true);
      expect((await rows<{ meta: Record<string, unknown> }>("select meta from public.audit_log where action = 'birth_date_corrected'"))[0].meta)
        .toMatchObject({ by: "guardian", method: "guardian_email_link", declaration: "parent_or_legal_guardian", contact_hash: sha("wali@contoh.id"), contact_masked: "w***@contoh.id" });
      // the account's own view and export never carry the hash
      await as(a);
      expect(JSON.stringify(await call("public.guardian_consent_status()"))).not.toContain(sha("wali@contoh.id"));
      expect(JSON.stringify(await call("public.export_account_data()"))).not.toMatch(/[0-9a-f]{64}/);
    });

    it("accepts nothing less than the typed name and the statement of being the parent/guardian", async () => {
      await seed(a, MINOR);
      await request(a, "tok-1");
      current.user = null;
      for (const body of [
        { token: tok("tok-1"), approve: true }, { token: tok("tok-1"), approve: true, verifier_name: "Sari Wulandari" },
        { token: tok("tok-1"), approve: true, verifier_name: "Sari Wulandari", is_guardian: false }, { token: tok("tok-1"), approve: true, is_guardian: true },
        { token: tok("tok-1"), approve: true, verifier_name: "S", is_guardian: true }, { token: tok("tok-1"), approve: "true", verifier_name: "Sari Wulandari", is_guardian: true },
      ]) expect((await guardianConfirm(send("POST", "/api/v1/consent/guardian/confirm", body))).status, JSON.stringify(body)).toBe(422);
      expect(await status(a)).toMatchObject({ status: "pending", account_state: "pending" });
    });
  });

  // ---- 3 ----------------------------------------------------------------------------------------------------
  describe("3: deletion requests are recorded and traceable; nothing is scheduled or deleted", () => {
    const deletion = async (name: string, action: "request" | "cancel", actor: string | null = null) => {
      current.user = actor;
      const response = await guardianDeletion(send("POST", "/api/v1/consent/guardian/deletion", { token: name, action }));
      return { status: response.status, body: (await response.json()) as Record<string, unknown> };
    };
    const own = async (method: "POST" | "DELETE", user: string | null) => {
      current.user = user;
      const response = await (method === "POST" ? requestDeletion : cancelDeletion)(send(method, "/api/v1/consent/deletion"));
      return { status: response.status, body: (await response.json()) as Record<string, unknown> };
    };

    it("gives a guardian who refused without asking for deletion a separate link to ask later, track it and take it back", async () => {
      await seed(a, MINOR);
      await request(a, "tok-1");
      const declined = await answer("tok-1", false);
      expect(declined.body).toMatchObject({ status: "declined", deletion_requested: false, deletion_token: expect.stringMatching(/^[A-Za-z0-9_-]{43}$/) });
      const link = declined.body.deletion_token as string;
      // the refusal blocks AI and deletes nothing
      expect(await status(a)).toMatchObject({ status: "declined", account_state: "pending", deletion_requests: [] });
      expect(await gate(a)).toEqual({ allowed: false, reason: "guardian_consent_required" });
      await as(a);
      expect(await call("public.set_ai_permission('profil', true)")).toEqual({ error: "guardian_consent_required" });
      // only the hash of the link is stored
      expect(await rows("select deletion_token_hash, deletion_token_expires_at > now() + interval '29 days' as month from public.guardian_consents")).toEqual([{ deletion_token_hash: sha(link), month: true }]);

      current.user = null;
      const seen = await guardianLookup(send("POST", "/api/v1/consent/guardian/lookup", { token: link }));
      expect(await seen.json()).toMatchObject({ kind: "deletion", student_name: "Raka", deletion_request: null });
      expect(await deletion(link, "request")).toEqual({ status: 200, body: { status: "recorded", scheduled: false } });
      // asking again (replay) records nothing new
      expect(await deletion(link, "request")).toEqual({ status: 200, body: { status: "recorded", scheduled: false } });
      expect(await rows("select requested_by, status from public.account_deletion_requests")).toEqual([{ requested_by: "guardian", status: "recorded" }]);
      // traceable by both sides, without any date of deletion
      const shown = await status(a);
      expect(shown.deletion_requests).toEqual([{ requested_by: "guardian", status: "recorded", requested_at: expect.any(String) }]);
      expect(JSON.stringify(shown)).not.toMatch(/due|scheduled_for|delete_at/);
      current.user = null;
      expect(await (await guardianLookup(send("POST", "/api/v1/consent/guardian/lookup", { token: link }))).json()).toMatchObject({ kind: "deletion", deletion_request: { status: "recorded" } });
      // the student cannot use the guardian's link or cancel the guardian's request
      expect((await deletion(link, "cancel", a)).status).toBe(403);
      expect((await own("DELETE", a)).status).toBe(404);
      // the guardian takes it back; a second cancel finds nothing
      expect(await deletion(link, "cancel")).toEqual({ status: 200, body: { status: "cancelled", scheduled: false } });
      expect((await deletion(link, "cancel")).status).toBe(404);
      expect(await rows("select status, cancelled_by from public.account_deletion_requests")).toEqual([{ status: "cancelled", cancelled_by: "guardian" }]);
      expect(await rows("select action, meta from public.audit_log where action like 'account_deletion%' order by at")).toEqual([
        { action: "account_deletion_requested", meta: { by: "guardian", scheduled: false } },
        { action: "account_deletion_request_cancelled", meta: { by: "guardian" } },
      ]);
      // through all of it: no account, profile or consent row was removed, and no function exists that would
      expect(await rows("select (select count(*)::int from auth.users) as users, (select count(*)::int from public.profiles) as profiles, (select count(*)::int from public.guardian_consents) as consents")).toEqual([{ users: 2, profiles: 2, consents: 1 }]);
      expect(await rows("select count(*)::int as n from pg_proc where proname ~ 'purge.*deletion'")).toEqual([{ n: 0 }]);
    });

    it("ends the guardian's deletion link when it expires, when a consent is verified, and for anything that is not that link", async () => {
      await seed(a, MINOR);
      await request(a, "tok-1");
      const link = (await answer("tok-1", false)).body.deletion_token as string;
      expect((await deletion(tok("lain"), "request")).status).toBe(404);
      expect((await deletion("pendek", "request")).status).toBe(422);
      current.user = null;
      expect((await guardianDeletion(send("POST", "/api/v1/consent/guardian/deletion", { token: link, action: "hapus-sekarang" }))).status).toBe(422);
      await superuser();
      await db.exec("update public.guardian_consents set deletion_token_expires_at = now() - interval '1 second'");
      expect((await deletion(link, "request")).status).toBe(404);
      await db.exec("reset role; update public.guardian_consents set deletion_token_expires_at = now() + interval '1 day'");
      await request(a, "tok-2");
      expect((await answer("tok-2", true)).status).toBe(200);
      expect((await deletion(link, "request")).status).toBe(404);
      expect(await rows("select count(*)::int as n from public.account_deletion_requests")).toEqual([{ n: 0 }]);
    });

    it("keeps an old deletion link dead after the consent verified since then has been revoked", async () => {
      await seed(a, MINOR);
      await request(a, "tok-1");
      const link = (await answer("tok-1", false)).body.deletion_token as string;
      await request(a, "tok-2", "wali-lain@contoh.id");
      expect((await answer("tok-2", true)).status).toBe(200);
      expect(await rows("select count(deletion_token_hash)::int as n from public.guardian_consents")).toEqual([{ n: 0 }]);
      await as(a);
      expect(await call("public.revoke_guardian_consent()")).toMatchObject({ status: "revoked" });
      current.user = null;
      expect((await guardianLookup(send("POST", "/api/v1/consent/guardian/lookup", { token: link }))).status).toBe(404);
      expect((await deletion(link, "request")).status).toBe(404);
      expect(await rows("select count(*)::int as n from public.account_deletion_requests")).toEqual([{ n: 0 }]);
    });

    it("records each guardian inbox's request on its own: the second one is not answered with the first one's", async () => {
      await seed(a, MINOR);
      await request(a, "tok-1");
      const first = (await answer("tok-1", false)).body.deletion_token as string;
      await request(a, "tok-2", "wali-lain@contoh.id");
      const second = (await answer("tok-2", false)).body.deletion_token as string;
      expect((await deletion(first, "request")).status).toBe(200);
      expect((await deletion(second, "request")).status).toBe(200);
      expect(await rows("select requested_by, status from public.account_deletion_requests")).toEqual([
        { requested_by: "guardian", status: "recorded" }, { requested_by: "guardian", status: "recorded" },
      ]);
      current.user = null;
      expect(await (await guardianLookup(send("POST", "/api/v1/consent/guardian/lookup", { token: second }))).json()).toMatchObject({ deletion_request: { status: "recorded" } });
      // the student can still ask either of them again, but not an inbox that asked for nothing
      expect(await request(a, "tok-3", "orang-ketiga@contoh.id")).toEqual({ error: "guardian_mismatch" });
      expect((await request(a, "tok-4", "wali-lain@contoh.id")).id).toEqual(expect.any(String));
      // each takes back its own, and only its own
      expect((await deletion(second, "cancel")).status).toBe(200);
      expect((await deletion(second, "cancel")).status).toBe(404);
      expect(await (await guardianLookup(send("POST", "/api/v1/consent/guardian/lookup", { token: first }))).json()).toMatchObject({ deletion_request: { status: "recorded" } });
    });

    it("records a deletion asked for with the refusal, without a date, and drops it if that guardian later consents", async () => {
      await seed(a, MINOR);
      await request(a, "tok-1");
      expect((await answer("tok-1", false, null, { request_deletion: true })).body).toMatchObject({ status: "declined", deletion_requested: true });
      expect(await status(a)).toMatchObject({ status: "declined", account_state: "pending", deletion_requests: [{ requested_by: "guardian", status: "recorded" }] });
      expect(await rows("select count(deletion_due_at)::int as due, count(deletion_requested_at)::int as old from public.guardian_consents")).toEqual([{ due: 0, old: 0 }]);
      await request(a, "tok-2");
      expect((await answer("tok-2", true)).status).toBe(200);
      expect(await status(a)).toMatchObject({ status: "verified", deletion_requests: [] });
    });

    it("lets the account ask from Profil and take its own request back; signed out it is refused", async () => {
      await seed(a, ADULT); // any account, not only a minor
      expect((await own("POST", null)).status).toBe(401);
      expect(await own("POST", a)).toEqual({ status: 200, body: { status: "recorded", scheduled: false } });
      expect(await own("POST", a)).toEqual({ status: 200, body: { status: "recorded", scheduled: false } });
      expect((await status(a)).deletion_requests).toEqual([{ requested_by: "student", status: "recorded", requested_at: expect.any(String) }]);
      // another account neither sees nor cancels it
      expect((await status(b)).deletion_requests).toEqual([]);
      expect((await own("DELETE", b)).status).toBe(404);
      await as(b);
      expect((await db.query("select count(*)::int as n from public.account_deletion_requests")).rows).toEqual([{ n: 0 }]);
      await as(a);
      expect((await db.query("select count(*)::int as n from public.account_deletion_requests")).rows).toEqual([{ n: 1 }]);
      for (const write of [
        `insert into public.account_deletion_requests (user_id, requested_by) values ('${a}', 'student')`,
        "update public.account_deletion_requests set status = 'cancelled'", "delete from public.account_deletion_requests",
        `select public.record_account_deletion_request('${b}', 'student', null, null)`,
      ]) await expect(db.query(write), write).rejects.toThrow(/permission denied/);
      expect(await own("DELETE", a)).toEqual({ status: 200, body: { status: "cancelled", scheduled: false } });
      expect((await own("DELETE", a)).status).toBe(404);
      expect(await rows("select actor_id, action from public.audit_log where action like 'account_deletion%' order by at")).toEqual([
        { actor_id: a, action: "account_deletion_requested" }, { actor_id: a, action: "account_deletion_request_cancelled" },
      ]);
      expect(await rows("select count(*)::int as n from auth.users")).toEqual([{ n: 2 }]);
    });
  });
});

describe("0010 age_status: same answers as 0008, without reading the timezone catalog for a known name (PGlite)", () => {
  const pg = new PGlite();
  const zones = ["Asia/Jakarta", "Asia/Makassar", "Asia/Jayapura", "UTC", "Pacific/Kiritimati", "Etc/GMT+12", "Etc/GMT-14", "America/New_York",
    "Asia/Kolkata", "Australia/Lord_Howe", "Pacific/Chatham", "Europe/London"];
  const invalid = [null, "", " ", "Mars/Phobos", "asia/jakarta", " Asia/Jakarta", "Asia/Jakarta ", "UTC+25", "+07:00", "WIB", "'; drop table public.profiles; --"];
  // around an 18th birthday on 29 November 2026 (and a leap-day one), at instants where the zones disagree on the date
  const instants = ["2026-11-27 23:59:59+00", "2026-11-28 09:59:59+00", "2026-11-28 10:00:00+00", "2026-11-28 16:59:59+00", "2026-11-28 17:00:00+00",
    "2026-11-29 00:00:00+00", "2026-11-29 11:59:59+00", "2026-11-29 12:00:00+00", "2026-11-30 12:00:00+00", "2026-12-31 23:30:00+00",
    "2027-01-01 00:30:00+00", "2026-02-28 20:00:00+00", "2026-03-01 05:00:00+00", "2024-02-29 03:00:00+00"];
  const compare = `
    select count(*)::int as n, count(*) filter (where public.age_status(d, y, z, t) is distinct from public.age_status_0008(d, y, z, t))::int as differ,
           count(distinct public.age_status(d, y, z, t))::int as answers
      from unnest($1::text[]) z, unnest($2::timestamptz[]) t, unnest($3::date[]) d, unnest($4::numeric[]) y`;

  beforeAll(async () => {
    await pg.exec(boot);
    for (const file of files.filter((name) => name <= "0010_guardian_hardening.sql")) await pg.exec(sql(file));
    const old = sql("0008_guardian_consent.sql");
    const from = old.indexOf("create function public.age_status(");
    await pg.exec(old.slice(from, old.indexOf("$$;", from) + 3).replace("public.age_status(", "public.age_status_0008("));
  }, 120_000);
  afterAll(() => pg.close());

  // 0008's definition costs about 15 ms a call here, so the samples are chosen rather than exhaustive
  const boundary = instants.slice(0, 9);
  const newYear = instants.slice(9, 11);
  const leap = instants.slice(11);
  const run = async (z: (string | null)[], t: string[], d: (string | null)[], y: (number | null)[]) => {
    const r = (await pg.query<{ n: number; differ: number; answers: number }>(compare, [z, t, d, y])).rows[0];
    expect(r.n).toBe(z.length * t.length * d.length * y.length);
    expect(r.differ).toBe(0);
    return r.answers;
  };

  it("gives 0008's answer for every sampled zone, instant, birth date and birth year", async () => {
    // the 18th birthday: the day before, the day, the day after, in every zone at every instant around it
    expect(await run(zones, boundary, ["2008-11-28", "2008-11-29", "2008-11-30"], [null])).toBe(2);
    // leap-day and 1 March birthdays; a birth date wins over a birth year sent with it
    expect(await run(zones, leap, ["2008-02-29", "2006-02-28", "2006-03-01"], [null, 2009])).toBe(2);
    // accounts that only have a birth year, across a new year; and no age at all
    expect(await run(zones, newYear, [null], [null, 2007, 2008, 2009])).toBe(3);
  }, 120_000);

  it("takes whatever is not a timezone name as Asia/Jakarta, exactly as 0008 does", async () => {
    const t = [boundary[3], boundary[4], newYear[0], newYear[1]];
    await run(invalid, t, ["2008-11-29"], [null, 2008]);
    await run(invalid, t, [null], [2008]);
    const jakarta = (await pg.query<{ differ: number }>(`
      select count(*) filter (where public.age_status(d, y, z, t) is distinct from public.age_status(d, y, 'Asia/Jakarta', t))::int as differ
        from unnest($1::text[]) z, unnest($2::timestamptz[]) t, unnest($3::date[]) d, unnest($4::numeric[]) y`, [invalid, t, [null, "2008-11-29"], [2008]])).rows[0];
    expect(jakarta.differ).toBe(0);
  }, 120_000);

  it("knows every name the server knows, and still honours one that is missing from its table", async () => {
    const missing = (await pg.query<{ n: number }>("select count(*)::int as n from pg_catalog.pg_timezone_names c where not exists (select 1 from public.timezone_names where name = c.name)")).rows[0];
    expect(missing.n).toBe(0);
    // 16:59:59 UTC on the 28th is already the 29th (the birthday) on Kiritimati, still the 28th in Jakarta
    const at = "2026-11-28 16:59:59+00";
    const ask = async () => (await pg.query<{ r: string }>("select public.age_status('2008-11-29', null, 'Pacific/Kiritimati', $1) as r", [at])).rows[0].r;
    expect(await ask()).toBe("adult");
    await pg.exec("delete from public.timezone_names where name = 'Pacific/Kiritimati'");
    expect(await ask()).toBe("adult");
    // a name left in the table that the server cannot use falls back instead of failing
    await pg.exec("insert into public.timezone_names values ('Mars/Phobos')");
    expect((await pg.query<{ r: string }>("select public.age_status('2008-11-29', null, 'Mars/Phobos', $1) as r", [at])).rows[0].r).toBe("minor");
  });

  it("is a table no role can read or write; only the database's own functions use it", async () => {
    const policies = (await pg.query<{ policyname: string; cmd: string; qual: string; with_check: string }>("select policyname, cmd, qual, with_check from pg_policies where schemaname = 'public' and tablename = 'timezone_names'")).rows;
    expect(policies).toEqual([{ policyname: "timezone_names_no_access", cmd: "ALL", qual: "false", with_check: "false" }]);
    for (const role of ["anon", "authenticated", "service_role"]) {
      await pg.exec(`set role ${role}`);
      await expect(pg.query("select 1 from public.timezone_names limit 1")).rejects.toThrow(/permission denied/);
      await pg.exec("reset role");
    }
  });
});

describe("0010 migration and rollback (PGlite)", () => {
  const shape = async (pg: PGlite) => (await pg.query<{ o: string }>(`
    select 'fn:' || p.oid::regprocedure || ' ' || md5(pg_get_functiondef(p.oid)) || ' ' || coalesce(p.proacl::text, '') as o
      from pg_proc p where p.pronamespace = 'public'::regnamespace
    union all select 'table:' || tablename from pg_tables where schemaname = 'public'
    union all select 'column:' || table_name || '.' || column_name from information_schema.columns where table_schema = 'public'
    union all select 'constraint:' || conname from pg_constraint where connamespace = 'public'::regnamespace
    union all select 'index:' || indexname from pg_indexes where schemaname = 'public'
    union all select 'policy:' || policyname from pg_policies where schemaname = 'public'
    union all select 'trigger:' || tgname from pg_trigger where not tgisinternal order by 1`)).rows.map((r) => r.o);

  it("moves 0008's deletion requests without deleting anything, and the down SQL puts back exactly what 0009 left", async () => {
    const pg = new PGlite();
    await pg.exec(boot);
    for (const file of files.filter((name) => name < "0010")) await pg.exec(sql(file));
    await pg.query("insert into auth.users (id) values ($1), ($2)", [a, b]);
    await pg.exec("insert into public.profiles (user_id) select id from auth.users on conflict do nothing");
    await pg.query("update public.profiles set display_name = 'Raka', jenjang = 'SMA/SMK', birth_date = $2 where user_id = $1", [a, MINOR]);
    // a guardian refused under 0008 and asked for deletion: a date seven days ahead was stored
    await pg.exec("set role service_role");
    const made = (await pg.query<{ r: Result }>("select public.create_guardian_consent_request($1, 'Bu Sari', $2, 'w***@contoh.id', $3, 'v1') as r", [a, sha("wali@contoh.id"), sha("t")])).rows[0].r;
    await pg.query("select public.record_guardian_consent_delivery($1, true, 'ref')", [made.id]);
    await pg.query("select public.confirm_guardian_consent($1, false, null, null, true)", [sha("t")]);
    await pg.exec("reset role");
    // b's guardian asked and took it back twice (two consent rows), then asked a third time
    await pg.query("update public.profiles set display_name = 'Dewi', jenjang = 'SMA/SMK', birth_date = $2 where user_id = $1", [b, MINOR]);
    for (const [i, cancelled] of [true, true, false].entries()) {
      await pg.query(`insert into public.guardian_consents (user_id, guardian_name, guardian_contact_hash, guardian_contact_masked, version, scope, token_expires_at, status, declined_at, deletion_requested_at, deletion_due_at, deletion_cancelled_at)
        values ($1, 'Pak Budi', $2, 'b***@contoh.id', 'v1', array['profil'], now(), 'declined', now(), now() - $3 * interval '1 day', now() + interval '7 days', case when $4 then now() end)`, [b, sha("budi@contoh.id"), 3 - i, cancelled]);
    }
    const before = await shape(pg);
    const counts = "select (select count(*)::int from auth.users) as users, (select count(*)::int from public.profiles) as profiles, (select count(*)::int from public.guardian_consents) as consents, (select count(*)::int from public.audit_log) as audit";
    const kept = (await pg.query(counts)).rows;

    await pg.exec(sql(files.find((name) => name.startsWith("0010"))!));
    expect((await pg.query(counts)).rows).toEqual(kept);
    expect((await pg.query("select user_id, requested_by, status from public.account_deletion_requests order by user_id, requested_at")).rows).toEqual([
      { user_id: a, requested_by: "guardian", status: "recorded" },
      // every cancellation b's guardian made is kept as history
      { user_id: b, requested_by: "guardian", status: "cancelled" }, { user_id: b, requested_by: "guardian", status: "cancelled" },
      { user_id: b, requested_by: "guardian", status: "recorded" },
    ]);
    expect((await pg.query("select relrowsecurity from pg_class where relname = 'account_deletion_requests'")).rows).toEqual([{ relrowsecurity: true }]);
    expect((await pg.query("select count(*)::int as n from pg_proc where proname = 'purge_guardian_requested_deletions'")).rows).toEqual([{ n: 0 }]);
    expect(await shape(pg)).not.toEqual(before);

    await pg.exec(readFileSync(new URL("../rollback/0010_guardian_hardening_down.sql", migrations), "utf8"));
    expect(await shape(pg)).toEqual(before);
    // what 0008 had stored is still there, and 0008's functions answer again
    expect((await pg.query(counts)).rows).toEqual(kept);
    expect((await pg.query("select count(deletion_requested_at)::int as n from public.guardian_consents")).rows).toEqual([{ n: 4 }]);
    await pg.exec("set role service_role");
    expect((await pg.query<{ r: Result }>("select public.purge_guardian_requested_deletions() as r")).rows[0].r).toEqual({ deleted: 0 });
    await pg.exec("reset role");
    // and 0010 applies again on top
    await pg.exec(sql(files.find((name) => name.startsWith("0010"))!));
    expect((await pg.query("select count(*)::int as n from public.account_deletion_requests")).rows).toEqual([{ n: 4 }]);
    await pg.close();
  }, 60000);
});
