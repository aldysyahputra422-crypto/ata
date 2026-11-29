// FR-AUTH-07: cost of one age_status call, 0008's definition against 0010's. Local only: PGlite always, and a
// local Postgres container when its name is given (`node scripts/ukur-age-status.mjs <container>`, read through
// `docker exec … psql`). Nothing here reaches a remote project.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";

const read = (file) => readFileSync(new URL(`../supabase/migrations/${file}`, import.meta.url), "utf8");
const cut = (text, from, to) => { const i = text.indexOf(from); return text.slice(i, text.indexOf(to, i) + to.length); };
const old = cut(read("0008_guardian_consent.sql"), "create function public.age_status(", "$$;").replace("public.age_status(", "public.age_status_0008(");
const now = cut(read("0010_guardian_hardening.sql"), "create table public.timezone_names", "$$;\n")
  .replace(/revoke all on public\.timezone_names[^;]*;/, "");
const setup = `${old}\n${now}
create function public.ukur(fn text, zone text, n int) returns numeric language plpgsql as $$
declare t0 timestamptz := clock_timestamp(); r text;
begin
  for i in 1..n loop
    execute format('select public.%I($1, null, $2, $3)', fn) into r using date '2008-11-29' + (i % 3), zone, timestamptz '2026-11-29 12:00+00' + i * interval '1 minute';
  end loop;
  return round((extract(epoch from clock_timestamp() - t0) * 1000 / n)::numeric, 4);
end $$;`;
const cases = [["zona sah (Asia/Jakarta)", "Asia/Jakarta"], ["zona sah (Pacific/Kiritimati)", "Pacific/Kiritimati"], ["zona tidak sah (Mars/Phobos)", "Mars/Phobos"], ["tanpa zona (null)", null]];
const n = 300;
const query = cases.map(([, zone]) => `select public.ukur('age_status_0008', ${zone ? `'${zone}'` : "null"}, ${n}) as lama, public.ukur('age_status', ${zone ? `'${zone}'` : "null"}, ${n}) as baru`);
const print = (engine, results) => {
  console.log(`\n${engine}: ms per panggilan (${n} panggilan)`);
  results.forEach(([lama, baru], i) => console.log(`  ${cases[i][0].padEnd(32)} 0008: ${String(lama).padStart(8)}   0010: ${String(baru).padStart(8)}`));
};

const pg = new PGlite();
await pg.exec(setup);
await pg.query(query[0]); // warm up
const lite = [];
for (const q of query) { const r = (await pg.query(q)).rows[0]; lite.push([r.lama, r.baru]); }
print("PGlite", lite);

const container = process.argv[2];
if (container) {
  const psql = (sql) => execFileSync("docker", ["exec", "-i", container, "psql", "-U", "postgres", "-qAt", "-F", " ", "-v", "ON_ERROR_STOP=1"], { input: sql }).toString();
  psql(`drop database if exists ukur_age_status; create database ukur_age_status;`);
  const inDb = (sql) => execFileSync("docker", ["exec", "-i", container, "psql", "-U", "postgres", "-d", "ukur_age_status", "-qAt", "-F", " ", "-v", "ON_ERROR_STOP=1"], { input: sql }).toString();
  inDb(setup);
  inDb(query[0]);
  const version = inDb("show server_version").trim();
  print(`Postgres ${version} (docker lokal)`, query.map((q) => inDb(q).trim().split(" ")));
  psql(`drop database ukur_age_status;`);
}
