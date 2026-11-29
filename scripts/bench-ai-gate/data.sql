insert into auth.users (id) select format('00000000-0000-4000-8000-%s', lpad(n::text, 12, '0'))::uuid from generate_series(1, 2000) n;
insert into auth.sessions (id, user_id) select format('11111111-0000-4000-8000-%s', lpad(n::text, 12, '0'))::uuid, format('00000000-0000-4000-8000-%s', lpad(n::text, 12, '0'))::uuid from generate_series(1, 2000) n;
insert into public.profiles (user_id) select id from auth.users on conflict do nothing;
insert into public.ai_permissions (user_id) select id from auth.users on conflict do nothing;
-- Accounts 1-1000: adults. 1001-2000: minors (16) with verified guardian consent. Three categories on for all.
update public.profiles set birth_date = '1995-05-05' where user_id in (select id from auth.users order by id limit 1000);
update public.profiles set birth_date = (current_date - interval '16 years')::date where birth_date is null;
insert into public.guardian_consents (user_id, status, version, scope, guardian_name, guardian_contact_hash, guardian_contact_masked, token_expires_at, delivery_status, verified_at, verification_method, verifier_name, verifier_declaration)
  select p.user_id, 'verified', 'v1', public.ai_categories(), 'Bu Sari', repeat('a', 64), 'w***@contoh.id', now() + interval '3 days', 'sent', now(), 'guardian_email_link', 'Sari', 'parent_or_legal_guardian'
  from public.profiles p where p.birth_date > '2000-01-01';
update public.ai_permissions set categories = categories || '{"lomba": true, "tugas": true, "profil": true}'::jsonb;
analyze;
