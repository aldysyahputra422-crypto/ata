-- EXPERIMENT ONLY, never a migration. Shows what the gate would cost if age_status (0008) did not read
-- pg_catalog.pg_timezone_names on every call. Same rule: a name that is not a known time zone means Asia/Jakarta.
create table public.bench_timezone_names as select name from pg_catalog.pg_timezone_names;
alter table public.bench_timezone_names add primary key (name);
create or replace function public.age_status(p_birth_date date, p_birth_year numeric, p_timezone text, p_at timestamptz default now())
returns text
language sql
stable
set search_path = ''
as $$
  select case
    when p_birth_date is not null then
      case when extract(year from age(t.today, p_birth_date)) >= 18 then 'adult' else 'minor' end
    when p_birth_year is not null then
      case when extract(year from t.today)::numeric - p_birth_year >= 19 then 'adult' else 'minor' end
    else 'unknown'
  end
  from (select (p_at at time zone coalesce(
    (select name from public.bench_timezone_names where name = p_timezone), 'Asia/Jakarta'))::date as today) t;
$$;
