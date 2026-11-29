\set uid random(1, 2000)
begin;
select set_config('role', 'authenticated', true), set_config('request.jwt.claims', json_build_object('sub', format('00000000-0000-4000-8000-%s', lpad(:uid::text, 12, '0')), 'session_id', format('11111111-0000-4000-8000-%s', lpad(:uid::text, 12, '0')))::text, true);
select public.can_process_ai('lomba');
commit;
begin;
select set_config('role', 'authenticated', true), set_config('request.jwt.claims', json_build_object('sub', format('00000000-0000-4000-8000-%s', lpad(:uid::text, 12, '0')), 'session_id', format('11111111-0000-4000-8000-%s', lpad(:uid::text, 12, '0')))::text, true);
select public.can_process_ai('tugas');
commit;
begin;
select set_config('role', 'authenticated', true), set_config('request.jwt.claims', json_build_object('sub', format('00000000-0000-4000-8000-%s', lpad(:uid::text, 12, '0')), 'session_id', format('11111111-0000-4000-8000-%s', lpad(:uid::text, 12, '0')))::text, true);
select public.can_process_ai('progres');
commit;
begin;
select set_config('role', 'authenticated', true), set_config('request.jwt.claims', json_build_object('sub', format('00000000-0000-4000-8000-%s', lpad(:uid::text, 12, '0')), 'session_id', format('11111111-0000-4000-8000-%s', lpad(:uid::text, 12, '0')))::text, true);
select public.can_process_ai('profil');
commit;
