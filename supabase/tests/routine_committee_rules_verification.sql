-- ============================================================
-- VERIFICATION — Routine Committee Rules, Save & Resume
-- ============================================================
-- Run in Supabase Dashboard -> SQL Editor AFTER applying
-- 20261217000000_routine_committee_rules.sql.
-- Wrapped in BEGIN ... ROLLBACK so nothing is kept. Success prints one row: PASS.
-- ============================================================

begin;

do $$
declare
  v_student uuid := '11111111-1111-4111-8111-1111111117a1';
  v_teacher uuid := '33333333-3333-4333-8333-3333333337a3';
  v_admin   uuid := '44444444-4444-4444-8444-4444444447a4';
  v_failed  boolean;
  v_count   int;
  v_text    text;
  v_who     record;
  v_version uuid := '55555555-5555-4555-8555-5555555557a5';
  v_changes jsonb;
  v_result  jsonb;
  v_periods jsonb;
begin
  insert into auth.users (id, email)
  values
    (v_student, 'verify-rcr-student@example.test'),
    (v_teacher, 'verify-rcr-teacher@example.test'),
    (v_admin,   'verify-rcr-admin@example.test')
  on conflict (id) do nothing;

  insert into public.profiles (id, email, name, role)
  values
    (v_student, 'verify-rcr-student@example.test', 'Student RCR', 'student'),
    (v_teacher, 'verify-rcr-teacher@example.test', 'Teacher RCR', 'teacher'),
    (v_admin,   'verify-rcr-admin@example.test',   'Admin RCR',   'admin')
  on conflict (id) do update set role = excluded.role;

  insert into public.solver_jobs (job_id, state, progress, created_by)
  values ('job-rcr-verify-1', 'solving', 0.4, v_admin), ('job-rcr-verify-2', 'queued', 0, v_admin);
  insert into public.solver_job_inputs (job_id, workbook_base64, request, lease_owner)
  values ('job-rcr-verify-1', 'UEsDBA==', '{"config": null}'::jsonb, 'engine-a');

  -- ─── 1. Saved solver input is for admins only ──────────────
  perform set_config('request.jwt.claims', '{}', true);
  set local role anon;
  v_failed := false;
  begin
    perform count(*) from public.solver_job_inputs;
  exception when insufficient_privilege then
    v_failed := true;
  end;
  if not v_failed then
    raise exception 'FAIL: anon was permitted to query solver_job_inputs';
  end if;
  reset role;

  for v_who in select * from (values (v_student, 'Student'), (v_teacher, 'Teacher')) as x(id, label) loop
    perform set_config('request.jwt.claims',
      json_build_object('sub', v_who.id::text, 'role', 'authenticated')::text, true);
    set local role authenticated;

    select count(*) into v_count from public.solver_job_inputs;
    if v_count <> 0 then
      raise exception 'FAIL: % read solver_job_inputs (count=%)', v_who.label, v_count;
    end if;

    update public.solver_job_inputs set lease_owner = 'stolen';
    get diagnostics v_count = row_count;
    if v_count <> 0 then
      raise exception 'FAIL: % changed solver_job_inputs', v_who.label;
    end if;

    delete from public.solver_job_inputs;
    get diagnostics v_count = row_count;
    if v_count <> 0 then
      raise exception 'FAIL: % deleted solver_job_inputs', v_who.label;
    end if;

    v_failed := false;
    begin
      insert into public.solver_job_inputs (job_id, workbook_base64, request, lease_owner)
      values ('job-rcr-verify-2', 'UEsDBA==', '{}'::jsonb, 'x');
    exception when insufficient_privilege then
      v_failed := true;
    end;
    if not v_failed then
      raise exception 'FAIL: % inserted into solver_job_inputs', v_who.label;
    end if;
    reset role;
  end loop;

  -- ─── 2. Admin: only the lease holder's write matches ───────
  perform set_config('request.jwt.claims',
    json_build_object('sub', v_admin::text, 'role', 'authenticated')::text, true);
  set local role authenticated;

  update public.solver_job_inputs set checkpoint_seq = 1
   where job_id = 'job-rcr-verify-1' and lease_owner = 'engine-b';
  get diagnostics v_count = row_count;
  if v_count <> 0 then
    raise exception 'FAIL: a process without the lease wrote a checkpoint';
  end if;
  update public.solver_job_inputs set checkpoint_seq = 1
   where job_id = 'job-rcr-verify-1' and lease_owner = 'engine-a';
  get diagnostics v_count = row_count;
  if v_count <> 1 then
    raise exception 'FAIL: the lease holder could not write a checkpoint';
  end if;

  -- ─── 3. One calendar type per batch ────────────────────────
  insert into public.section_policies (batch, section, calendar_system)
  values ('RCR9', 'A', 'trimester');
  insert into public.section_policies (batch, section) values ('RCR9', 'B');
  select calendar_system into v_text from public.section_policies where batch = 'RCR9' and section = 'B';
  if v_text <> 'trimester' then
    raise exception 'FAIL: a new section did not take the calendar type of its batch (%)', v_text;
  end if;

  update public.section_policies set calendar_system = 'bi_semester' where batch = 'RCR9' and section = 'A';
  select count(*) into v_count from public.section_policies
   where batch = 'RCR9' and calendar_system = 'bi_semester';
  if v_count <> 2 then
    raise exception 'FAIL: changing one section did not change the batch (%)', v_count;
  end if;

  insert into public.section_policies (batch, section, calendar_system)
  values ('RCR9', 'A', 'trimester'), ('RCR9', 'B', 'trimester'), ('RCR9', 'C', 'trimester')
  on conflict (batch, section) do update set calendar_system = excluded.calendar_system;
  select count(*) into v_count from public.section_policies
   where batch = 'RCR9' and calendar_system = 'trimester';
  if v_count <> 3 then
    raise exception 'FAIL: saving a whole batch did not change every section (%)', v_count;
  end if;

  update public.section_policies set avoid_days = array['Friday'], avoid_day_rank = 1
   where batch = 'RCR9' and section = 'A';
  v_failed := false;
  begin
    update public.section_policies set avoid_days = array['Someday'] where batch = 'RCR9';
  exception when check_violation then
    v_failed := true;
  end;
  if not v_failed then
    raise exception 'FAIL: section_policies accepted an unknown day';
  end if;

  -- ─── 4. Value checks ───────────────────────────────────────
  insert into public.catalog_courses (code, title, class_type, credit, fixed_rooms, lab_layout)
  values ('RCR-9999', 'Verification lab', 'lab', 1.5, array['LAB-X'], 'one_beside_one_other_day');
  v_failed := false;
  begin
    update public.catalog_courses set lab_layout = 'anywhere' where code = 'RCR-9999';
  exception when check_violation then
    v_failed := true;
  end;
  if not v_failed then
    raise exception 'FAIL: catalog_courses accepted an unknown lab layout';
  end if;

  reset role;

  -- ─── Departments: working place and degree stay apart ──────
  select count(*) into v_count from information_schema.columns
   where table_schema = 'public' and table_name = 'timetable_faculty'
     and column_name in ('employment_dept', 'education_dept', 'education_degree', 'education_institution')
     and is_nullable = 'YES';
  if v_count <> 4 then
    raise exception 'FAIL: expected 4 optional department fields, found %', v_count;
  end if;
  v_failed := false;
  begin
    insert into public.timetable_faculty (acronym, employment_dept) values ('RCR-DEPT', '   ');
  exception when check_violation then
    v_failed := true;
  end;
  if not v_failed then
    raise exception 'FAIL: timetable_faculty accepted a blank working department';
  end if;

  select is_nullable || ' ' || column_default into v_text from information_schema.columns
   where table_schema = 'public' and table_name = 'timetable_settings' and column_name = 'semester_review';
  if v_text is distinct from 'NO ''{}''::jsonb' then
    raise exception 'FAIL: semester_review is %', v_text;
  end if;

  -- ─── 5. Finishing a job removes its saved input ────────────
  delete from public.solver_jobs where job_id = 'job-rcr-verify-1';
  select count(*) into v_count from public.solver_job_inputs where job_id = 'job-rcr-verify-1';
  if v_count <> 0 then
    raise exception 'FAIL: saved input outlived its job';
  end if;

  -- ─── 6. Functions pin search_path and cannot be called ─────
  select count(*) into v_count
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'academic_private'
     and p.proname in ('inherit_batch_calendar', 'sync_batch_calendar')
     and p.proconfig @> array['search_path=""']
     and not has_function_privilege('authenticated', p.oid, 'execute')
     and not has_function_privilege('anon', p.oid, 'execute');
  if v_count <> 2 then
    raise exception 'FAIL: batch calendar functions are not locked down (%)', v_count;
  end if;

  -- ─── 7. Course Assignments are for admins only ─────────────
  perform set_config('request.jwt.claims',
    json_build_object('sub', v_admin::text, 'role', 'authenticated')::text, true);
  set local role authenticated;
  insert into public.timetable_distribution_boards (source_name, rows)
  values ('RCR verify', '[{"course_code": "RCR-101"}]'::jsonb);
  select count(*) into v_count from public.timetable_distribution_boards where source_name = 'RCR verify';
  if v_count <> 1 then
    raise exception 'FAIL: an admin could not save and read course assignments';
  end if;
  reset role;

  perform set_config('request.jwt.claims', '{}', true);
  set local role anon;
  v_failed := false;
  begin
    perform count(*) from public.timetable_distribution_boards;
  exception when insufficient_privilege then
    v_failed := true;
  end;
  if not v_failed then
    raise exception 'FAIL: anon was permitted to query course assignments';
  end if;
  reset role;

  for v_who in select * from (values (v_student, 'Student'), (v_teacher, 'Teacher')) as x(id, label) loop
    perform set_config('request.jwt.claims',
      json_build_object('sub', v_who.id::text, 'role', 'authenticated')::text, true);
    set local role authenticated;
    select count(*) into v_count from public.timetable_distribution_boards;
    if v_count <> 0 then
      raise exception 'FAIL: % read course assignments (count=%)', v_who.label, v_count;
    end if;
    update public.timetable_distribution_boards set source_name = 'stolen';
    get diagnostics v_count = row_count;
    if v_count <> 0 then
      raise exception 'FAIL: % changed course assignments', v_who.label;
    end if;
    v_failed := false;
    begin
      insert into public.timetable_distribution_boards (source_name, rows) values ('x', '[]'::jsonb);
    exception when insufficient_privilege then
      v_failed := true;
    end;
    if not v_failed then
      raise exception 'FAIL: % added course assignments', v_who.label;
    end if;
    reset role;
  end loop;

  -- ─── 8. Appointing a teacher and changing slot times ───────
  insert into public.timetable_faculty (acronym, employment_type, to_be_appointed)
  values ('NRCR', 'adjunct', true);
  delete from public.timetable_distribution_boards;
  insert into public.timetable_distribution_boards (source_name, rows, row_count, updated_at)
  values ('RCR verify', '[{"courseCode": "RCR-1", "teacherAcronyms": ["NRCR"]}]'::jsonb, 1, '2026-01-01T00:00:00Z');
  update public.routines set is_active = false where is_active;
  update public.routine_versions set is_active = false where is_active;
  insert into public.routine_versions (id, semester_label, source, row_count, is_active)
  values (v_version, 'RCR', 'manual', 2, true);
  insert into public.routines
    (day, time_start, time_end, subject, subject_code, teacher_code, teacher_codes, room, batch, section, semester, is_active, routine_version_id)
  values
    ('Monday', '08:50', '10:05', 'RCR', 'RCR-1', 'NRCR', array['NRCR'], 'R1', 'RCR', 'A', 1, true, v_version),
    ('Monday', '10:10', '11:25', 'RCR', 'RCR-2', 'OTHER', array['OTHER'], 'R1', 'RCR', 'A', 1, true, v_version);
  select jsonb_agg(jsonb_build_object('id', id, 'from', 'NRCR', 'teacher_code', 'RCRT',
                                      'teacher_codes', array['RCRT'], 'teacher_name', 'Teacher RCR'))
    into v_changes from public.routines where routine_version_id = v_version and subject_code = 'RCR-1';

  for v_who in select * from (values (null::uuid, 'anon'), (v_student, 'Student'), (v_teacher, 'Teacher')) as x(id, label) loop
    perform set_config('request.jwt.claims',
      case when v_who.id is null then '{}' else json_build_object('sub', v_who.id::text, 'role', 'authenticated')::text end, true);
    if v_who.id is null then set local role anon; else set local role authenticated; end if;
    v_count := 0;
    begin
      perform public.appoint_teacher('[{"courseCode": "X"}]'::jsonb, '2026-01-01T00:00:00Z'::timestamptz, '[]'::jsonb, null);
    exception when insufficient_privilege then
      v_count := v_count + 1;
    end;
    begin
      perform public.change_slot_times('[{"idx": 1}]'::jsonb, '[]'::jsonb);
    exception when insufficient_privilege then
      v_count := v_count + 1;
    end;
    if v_count <> 2 then
      raise exception 'FAIL: % could appoint a teacher or change slot times', v_who.label;
    end if;
    reset role;
  end loop;

  perform set_config('request.jwt.claims',
    json_build_object('sub', v_admin::text, 'role', 'authenticated')::text, true);
  set local role authenticated;
  -- A stale page and a stale class change nothing at all.
  v_count := 0;
  begin
    perform public.appoint_teacher('[{"courseCode": "X"}]'::jsonb, '2025-01-01T00:00:00Z'::timestamptz, v_changes, 'NRCR');
  exception when serialization_failure then
    v_count := v_count + 1;
  end;
  begin
    perform public.appoint_teacher('[{"courseCode": "X"}]'::jsonb, '2026-01-01T00:00:00Z'::timestamptz,
      jsonb_set(v_changes, '{0,from}', '"SOMEONE"'), 'NRCR');
  exception when serialization_failure then
    v_count := v_count + 1;
  end;
  select count(*) + v_count into v_count from public.timetable_distribution_boards
   where rows @> '[{"teacherAcronyms": ["NRCR"]}]'::jsonb;
  if v_count <> 3 then
    raise exception 'FAIL: a stale appointment was accepted or half saved (%)', v_count;
  end if;

  v_result := public.appoint_teacher(
    '[{"courseCode": "RCR-1", "teacherAcronyms": ["RCRT"]}]'::jsonb, '2026-01-01T00:00:00Z'::timestamptz, v_changes, 'NRCR');
  if v_result ->> 'classes' <> '1' or v_result ->> 'removed' <> 'true' then
    raise exception 'FAIL: appointing returned %', v_result;
  end if;
  select count(*) into v_count from public.routines
   where routine_version_id = v_version and (teacher_code, teacher_name) in (('RCRT', 'Teacher RCR'), ('OTHER', null));
  if v_count <> 1 or exists (select 1 from public.timetable_faculty where acronym = 'NRCR') then
    raise exception 'FAIL: the published class or the open post was not updated';
  end if;
  if not exists (select 1 from public.routine_versions where id = v_version and snapshot_rows @> '[{"teacher_code": "RCRT"}]'::jsonb) then
    raise exception 'FAIL: the archive copy does not show the appointed teacher';
  end if;

  -- The second slot moves onto the old time of the first one.
  select periods into v_periods from public.timetable_settings where id = 1;
  v_result := public.change_slot_times(coalesce(v_periods, '[]'::jsonb) || '[{"idx": 99}]'::jsonb,
    '[{"from_start": "08:50", "from_end": "10:05", "to_start": "08:00", "to_end": "08:50"},
      {"from_start": "10:10", "from_end": "11:25", "to_start": "08:50", "to_end": "10:05"}]'::jsonb);
  select string_agg(subject_code || ' ' || time_start, ', ' order by time_start) into v_text
    from public.routines where routine_version_id = v_version;
  if v_result ->> 'classes' <> '2' or v_text <> 'RCR-1 08:00:00, RCR-2 08:50:00' then
    raise exception 'FAIL: classes did not follow the new slot times (%, %)', v_result, v_text;
  end if;
  reset role;

  select count(*) into v_count
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where p.proname in ('appoint_teacher', 'change_slot_times', 'refresh_active_snapshot')
     and p.proconfig @> array['search_path=""']
     and not has_function_privilege('anon', p.oid, 'execute')
     and has_function_privilege('authenticated', p.oid, 'execute') = (n.nspname = 'public');
  if v_count <> 3 then
    raise exception 'FAIL: the new functions are not locked down (%)', v_count;
  end if;

  -- ─── 9. Classes per week table ─────────────────────────────
  select classes_per_week -> 'lab' ->> '2' into v_text from public.timetable_settings where id = 1;
  if v_text is distinct from '3' then
    raise exception 'FAIL: the classes per week table has no default (%)', v_text;
  end if;
  v_failed := false;
  begin
    update public.timetable_settings set classes_per_week = '{"theory": {"3": 2}}'::jsonb where id = 1;
  exception when check_violation then
    v_failed := true;
  end;
  if not v_failed then
    raise exception 'FAIL: an incomplete classes per week table was accepted';
  end if;
end $$;

select 'PASS: routine committee rules, save and resume' as result;

rollback;
