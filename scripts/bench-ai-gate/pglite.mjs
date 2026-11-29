// The same measurement as run.sh, in PGlite (the in-process Postgres the test suite uses). One connection, so it
// gives the time of one check only, not capacity. Usage: [SKIP=0010] node scripts/bench-ai-gate/pglite.mjs
import { readFileSync, readdirSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";

const here = new URL("./", import.meta.url);
const migrations = new URL("../../supabase/migrations/", import.meta.url);
const db = new PGlite();
// setup.sql fills auth tables that the migrations' triggers turn into profiles, so the stub schema comes first.
const [stub, accounts] = readFileSync(new URL("setup.sql", here), "utf8").split(/(?=^insert into auth\.users)/m);
await db.exec(stub);
// SKIP=0010 leaves a migration out, to compare the gate with and without it (0011 does not need 0010).
const skip = (process.env.SKIP ?? "").split(",").filter(Boolean);
for (const file of readdirSync(migrations).sort()) {
  if (!skip.some((prefix) => file.startsWith(prefix))) await db.exec(readFileSync(new URL(file, migrations), "utf8"));
}
await db.exec(accounts);
await db.exec(readFileSync(new URL("data.sql", here), "utf8"));

const as = (n) => {
  const tail = String(n).padStart(12, "0");
  return db.query("select set_config('role', 'authenticated', false), set_config('request.jwt.claims', $1, false)", [
    JSON.stringify({ sub: `00000000-0000-4000-8000-${tail}`, session_id: `11111111-0000-4000-8000-${tail}` }),
  ]);
};
const sets = { 1: ["profil", "lomba"], 3: ["profil", "lomba", "tugas", "progres"], 8: ["profil", "akademik", "lomba", "tugas", "progres", "evaluasi", "ingatan", "dokumen"] };
async function time(label, check, rounds = 200) {
  const samples = [];
  for (let i = 0; i < rounds; i += 1) {
    await as(1 + Math.floor(Math.random() * 2000));
    const start = performance.now();
    await check();
    samples.push(performance.now() - start);
  }
  samples.sort((x, y) => x - y);
  const mean = samples.reduce((x, y) => x + y, 0) / rounds;
  console.log(`${label.padEnd(16)} mean ${mean.toFixed(2)} ms  p50 ${samples[rounds >> 1].toFixed(2)} ms  p95 ${samples[Math.floor(rounds * 0.95)].toFixed(2)} ms`);
}
for (const [k, categories] of Object.entries(sets)) {
  await time(`poll_before_k${k}`, async () => { for (const c of categories) await db.query("select public.can_process_ai($1)", [c]); });
  await time(`poll_after_k${k}`, () => db.query("select public.can_process_ai_many($1)", [categories]));
}
await as(7); console.log("adult:", JSON.stringify((await db.query("select public.can_process_ai_many($1) as r", [sets[3]])).rows[0].r));
await as(1500); console.log("minor, verified:", JSON.stringify((await db.query("select public.can_process_ai_many($1) as r", [sets[3]])).rows[0].r));
await db.exec("reset role"); console.log("pg_timezone_names rows:", (await db.query("select count(*)::int as c from pg_catalog.pg_timezone_names")).rows[0].c);
await db.close();
