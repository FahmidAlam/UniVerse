-- ============================================================
-- VERIFICATION — Required Days Off & Room Rules
-- ============================================================
-- Run in Supabase Dashboard -> SQL Editor AFTER applying
-- 20261219000000_section_days_off_and_room_rules.sql.
-- Wrapped in BEGIN ... ROLLBACK so nothing is kept. Success prints one row: PASS.
-- ============================================================

begin;

do $$
declare
  v_student uuid := '11111111-1111-4111-8111-1111111119b1';
  v_admin   uuid := '44444444-4444-4444-8444-4444444449b4';
  v_failed  boolean;
  v_count   int;
  v_days    text[];
begin
  insert into auth.users (id, email)
  values (v_student, 'verify-sdr-student@example.test'), (v_admin, 'verify-sdr-admin@example.test')
  on conflict (id) do nothing;
  insert into public.profiles (id, email, name, role)
  values
    (v_student, 'verify-sdr-student@example.test', 'Student SDR', 'student'),
    (v_admin,   'verify-sdr-admin@example.test',   'Admin SDR',   'admin')
  on conflict (id) do update set role = excluded.role;

  -- ─── 1. The five columns exist, are required and start empty ───
  select count(*) into v_count from information_schema.columns
   where table_schema = 'public' and is_nullable = 'NO' and data_type = 'ARRAY'
     and column_default like '''{}''%'
     and (table_name, column_name) in (
       ('section_policies', 'required_off_days'),
       ('timetable_rooms', 'excluded_batches_theory'), ('timetable_rooms', 'excluded_batches_lab'),
       ('timetable_faculty', 'required_rooms_theory'), ('timetable_faculty', 'required_rooms_lab'));
  if v_count <> 5 then
    raise exception 'FAIL: expected 5 new columns, found %', v_count;
  end if;

  -- ─── 2. An admin can save a required day off ───────────────────
  perform set_config('request.jwt.claims',
    json_build_object('sub', v_admin::text, 'role', 'authenticated')::text, true);
  set local role authenticated;
  insert into public.section_policies (batch, section, required_off_days) values ('SDR9', 'A', '{Friday}');
  select required_off_days into v_days from public.section_policies where batch = 'SDR9' and section = 'A';
  if v_days is distinct from array['Friday'] then
    raise exception 'FAIL: the required day off was not saved (%)', v_days;
  end if;

  -- ─── 3. Wrong day names and double use are refused ─────────────
  v_failed := false;
  begin
    update public.section_policies set required_off_days = '{Fryday}' where batch = 'SDR9';
  exception when check_violation then
    v_failed := true;
  end;
  if not v_failed then
    raise exception 'FAIL: an unknown day name was accepted';
  end if;

  v_failed := false;
  begin
    update public.section_policies set avoid_days = '{Friday}' where batch = 'SDR9';
  exception when check_violation then
    v_failed := true;
  end;
  if not v_failed then
    raise exception 'FAIL: a day was accepted as both required off and only avoided';
  end if;
  reset role;

  -- ─── 4. A student cannot change any of them ────────────────────
  perform set_config('request.jwt.claims',
    json_build_object('sub', v_student::text, 'role', 'authenticated')::text, true);
  set local role authenticated;
  update public.section_policies set required_off_days = '{}' where batch = 'SDR9';
  get diagnostics v_count = row_count;
  if v_count <> 0 then
    raise exception 'FAIL: a student changed a required day off';
  end if;
  update public.timetable_rooms set excluded_batches_theory = '{1}';
  get diagnostics v_count = row_count;
  if v_count <> 0 then
    raise exception 'FAIL: a student changed the batches of a room';
  end if;
  update public.timetable_faculty set required_rooms_theory = '{X}';
  get diagnostics v_count = row_count;
  if v_count <> 0 then
    raise exception 'FAIL: a student changed the rooms of a teacher';
  end if;
  reset role;
end $$;

select 'PASS: required days off and room rules' as result;

rollback;
