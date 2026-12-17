-- ============================================================
-- MIGRATION 20261217000000 — Routine Committee Rules, Save & Resume
-- ============================================================
-- Strictly additive and safe to run more than once. Deletes nothing.
-- Run in Supabase Dashboard -> SQL Editor: Staging (oqwvxplteqtlrhktsplj)
-- first, then supabase/tests/routine_committee_rules_verification.sql.
-- Rollback: supabase/reconciliation/rollback_20261217000000_routine_committee_rules.sql
--
-- Adds:
--   1. Sections: days to avoid and their order; one calendar type per batch.
--   2. Courses: optional fixed rooms; where the lab of a double-class theory goes.
--   3. Faculty: optional daily maximum; "follow the policy" and "only these
--      slots on their days" for green slots; whether the type was confirmed;
--      the department a teacher works in, apart from where they studied.
--   4. Course Assignments: notes which records decide who teaches.
--   5. Settings: which of last semester's values were confirmed for this one.
--   6. Solver jobs: resume bookkeeping and an admin-only table with the saved
--      input and the last finished step.
--   7. Special courses, teachers still to be appointed, the "Classes per week"
--      table and the switch that matches rooms to student numbers.
--   8. Two admin-only functions that change Course Assignments or the slot times
--      together with the published routine, so the two can never disagree.
-- ============================================================

begin;

-- ─── 1. Sections ───────────────────────────────────────────────────────────

alter table public.section_policies
  add column if not exists avoid_days text[] not null default '{}',
  add column if not exists avoid_day_rank int;

comment on column public.section_policies.avoid_days is
  'Days this section should stay free when possible (SEC-08).';
comment on column public.section_policies.avoid_day_rank is
  'Order in which avoided days are given up: 1 first. Empty means last.';

alter table public.section_policies
  drop constraint if exists section_policies_avoid_days_ck,
  add constraint section_policies_avoid_days_ck check (
    avoid_days <@ array['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday']::text[]
    and cardinality(avoid_days) <= 5
  ),
  drop constraint if exists section_policies_avoid_day_rank_ck,
  add constraint section_policies_avoid_day_rank_ck check (
    avoid_day_rank is null or avoid_day_rank between 1 and 98
  );

-- A new section takes the calendar type its batch already has.
create or replace function academic_private.inherit_batch_calendar()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_calendar text;
begin
  -- An upsert of a section that already exists is a change, not a new section.
  if exists (
    select 1 from public.section_policies s
    where academic_private.label_key(s.batch) = academic_private.label_key(new.batch)
      and academic_private.label_key(s.section) = academic_private.label_key(new.section)
  ) then
    return new;
  end if;
  select s.calendar_system into v_calendar
    from public.section_policies s
   where academic_private.label_key(s.batch) = academic_private.label_key(new.batch)
     and s.is_active
   order by s.updated_at desc
   limit 1;
  if v_calendar is not null then
    new.calendar_system := v_calendar;
  end if;
  return new;
end;
$$;

-- Changing the calendar type of one section changes the whole batch.
create or replace function academic_private.sync_batch_calendar()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  update public.section_policies s
     set calendar_system = new.calendar_system
   where academic_private.label_key(s.batch) = academic_private.label_key(new.batch)
     and s.calendar_system is distinct from new.calendar_system;
  return null;
end;
$$;

revoke all on function academic_private.inherit_batch_calendar() from public, anon, authenticated;
revoke all on function academic_private.sync_batch_calendar() from public, anon, authenticated;

drop trigger if exists section_policies_inherit_batch_calendar on public.section_policies;
create trigger section_policies_inherit_batch_calendar
  before insert on public.section_policies
  for each row execute function academic_private.inherit_batch_calendar();

drop trigger if exists section_policies_sync_batch_calendar on public.section_policies;
create trigger section_policies_sync_batch_calendar
  after update of calendar_system on public.section_policies
  for each row
  when (old.calendar_system is distinct from new.calendar_system and pg_trigger_depth() = 0)
  execute function academic_private.sync_batch_calendar();

-- ─── 2. Courses ────────────────────────────────────────────────────────────

alter table public.catalog_courses
  add column if not exists fixed_rooms text[] not null default '{}',
  add column if not exists lab_layout text not null default 'inherit';

comment on column public.catalog_courses.fixed_rooms is
  'Only these rooms may host the course (RM-09). Empty means the normal room rules.';
comment on column public.catalog_courses.lab_layout is
  'Placement of the lab of a double-class theory (CRS-07); inherit follows the policy.';

alter table public.catalog_courses
  drop constraint if exists catalog_courses_lab_layout_ck,
  add constraint catalog_courses_lab_layout_ck check (
    lab_layout in ('inherit', 'off', 'one_beside_one_other_day')
  );

-- ─── 3. Faculty ────────────────────────────────────────────────────────────

alter table public.timetable_faculty
  add column if not exists max_classes_per_day int,
  add column if not exists employment_type_confirmed boolean not null default false;

comment on column public.timetable_faculty.max_classes_per_day is
  'Personal daily class limit (FAC-07). Empty means the policy limit.';
comment on column public.timetable_faculty.employment_type_confirmed is
  'False until an admin saves the type, so a default is never mistaken for a decision.';

alter table public.timetable_faculty
  alter column preferred_slots_mode set default 'inherit',
  drop constraint if exists timetable_faculty_preferred_slots_mode_ck,
  add constraint timetable_faculty_preferred_slots_mode_ck check (
    preferred_slots_mode in ('inherit', 'soft', 'strict', 'strict_days')
  ),
  drop constraint if exists timetable_faculty_max_classes_per_day_ck,
  add constraint timetable_faculty_max_classes_per_day_ck check (
    max_classes_per_day is null or max_classes_per_day between 1 and 12
  );

-- Where a teacher works and where they studied are different facts. `dept` mixed
-- them, so it is kept as it was and no longer shown as the department.
alter table public.timetable_faculty
  add column if not exists employment_dept text,
  add column if not exists education_dept text,
  add column if not exists education_degree text,
  add column if not exists education_institution text;

comment on column public.timetable_faculty.employment_dept is
  'Department the teacher works in, entered or confirmed by an admin. Empty means not recorded.';
comment on column public.timetable_faculty.education_dept is
  'Department of the teacher''s degree. Educational background, not the employer.';
comment on column public.timetable_faculty.education_degree is
  'Degree, for example MSc in CSE. Educational background.';
comment on column public.timetable_faculty.education_institution is
  'University or college of the degree. Educational background.';
comment on column public.timetable_faculty.dept is
  'Earlier recorded department of unknown meaning, kept unchanged. Use employment_dept and education_dept.';
comment on column public.timetable_faculty.courses is
  'Unused earlier list. Who teaches what is in timetable_distribution_boards.rows.';

alter table public.timetable_faculty
  drop constraint if exists timetable_faculty_employment_dept_ck,
  add constraint timetable_faculty_employment_dept_ck check (
    employment_dept is null or (employment_dept = btrim(employment_dept) and length(employment_dept) between 1 and 80)
  );

-- Values such as "MATH, SUST" name a degree department and its university. Only
-- these are copied, only into empty fields; the original value stays in `dept`.
-- A plain value such as "CSE" does not say which of the two it is, so it is left
-- for an admin.
update public.timetable_faculty
   set education_dept = btrim(split_part(dept, ',', 1)),
       education_institution = btrim(split_part(dept, ',', 2))
 where dept ~ '^[^,]*[^,[:space:]][^,]*,[^,]*[^,[:space:]][^,]*$'
   and education_dept is null
   and education_degree is null
   and education_institution is null;

-- ─── 4. Course Assignments ─────────────────────────────────────────────────
-- No data changes. The saved matrix is the only record of who teaches what.
-- It names staff and their load and only the admin web app reads it, so reading
-- is now for admins, as on the other configuration tables.

revoke all on table public.timetable_distribution_boards from anon;
grant select, insert, update, delete on table public.timetable_distribution_boards to authenticated;

drop policy if exists read_all on public.timetable_distribution_boards;
drop policy if exists timetable_distribution_boards_select on public.timetable_distribution_boards;
create policy timetable_distribution_boards_select on public.timetable_distribution_boards
  for select to authenticated
  using (public.is_admin());

drop policy if exists admin_write on public.timetable_distribution_boards;
create policy admin_write on public.timetable_distribution_boards
  for all to authenticated
  using (public.is_admin())
  with check (public.is_admin());

comment on table public.timetable_distribution_boards is
  'Course Assignments (CRS-05): who teaches which course in which section. Uploads and edits in the web app both write here.';

-- ─── 5. New semester check ─────────────────────────────────────────────────

alter table public.timetable_settings
  add column if not exists semester_review jsonb not null default '{}'::jsonb;

comment on column public.timetable_settings.semester_review is
  'Saved values an admin confirmed for a semester: {"semester": "...", "kept": [...]}.';

alter table public.timetable_settings
  drop constraint if exists timetable_settings_semester_review_ck,
  add constraint timetable_settings_semester_review_ck check (jsonb_typeof(semester_review) = 'object');

-- ─── 6. Save & resume ──────────────────────────────────────────────────────

alter table public.solver_jobs
  add column if not exists resume_count int not null default 0,
  add column if not exists can_resume boolean not null default false,
  add column if not exists input_fingerprint text;

-- One row per unfinished job; the engine deletes it when the routine is done.
-- Kept apart from solver_jobs because scope readers may see job status, while
-- the workbook holds staff data and is for admins only.
create table if not exists public.solver_job_inputs (
  job_id text primary key references public.solver_jobs(job_id) on delete cascade,
  workbook_base64 text not null check (length(workbook_base64) between 1 and 21000000),
  request jsonb not null check (jsonb_typeof(request) = 'object'),
  checkpoint jsonb,
  checkpoint_seq int not null default 0,
  claimed_seq int not null default 0,
  stalled_restarts int not null default 0,
  resume_count int not null default 0,
  lease_owner text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists solver_job_inputs_updated_at_idx
  on public.solver_job_inputs (updated_at);

drop trigger if exists solver_job_inputs_touch_updated_at on public.solver_job_inputs;
create trigger solver_job_inputs_touch_updated_at
  before update on public.solver_job_inputs
  for each row execute function academic_private.touch_updated_at();

alter table public.solver_job_inputs enable row level security;
revoke all on table public.solver_job_inputs from public, anon, authenticated;
grant select, insert, update, delete on table public.solver_job_inputs to authenticated, service_role;

drop policy if exists solver_job_inputs_admin on public.solver_job_inputs;
create policy solver_job_inputs_admin on public.solver_job_inputs
  for all to authenticated
  using (public.is_admin())
  with check (public.is_admin());

-- ─── 7. Special courses, open posts and settings ───────────────────────────

alter table public.catalog_courses
  add column if not exists is_special boolean not null default false;
comment on column public.catalog_courses.is_special is
  'Special course such as ACM practice (CRS-09): placed by hand, never sent to the solver.';

alter table public.timetable_faculty
  add column if not exists to_be_appointed boolean not null default false;
comment on column public.timetable_faculty.to_be_appointed is
  'Stands for a teacher who is not appointed yet, such as N1 (FAC-11).';

alter table public.timetable_settings
  add column if not exists classes_per_week jsonb not null
    default '{"theory": {"3": 2, "2": 1}, "lab": {"2": 3, "1.5": 2, "1": 1}}'::jsonb,
  add column if not exists match_room_sizes boolean not null default false;
comment on column public.timetable_settings.classes_per_week is
  'Classes a week by credit (CRS-01, CRS-02). A course can have its own number on the Courses page.';
comment on column public.timetable_settings.match_room_sizes is
  'True when a class must fit the seats of its room (RM-08). Off by default.';
comment on column public.timetable_settings.weeks_in_term is
  'Not used by the web app or the engine any more.';
comment on column public.timetable_settings.fixed_sessions_per_week is
  'Not used by the web app or the engine any more. See classes_per_week.';

alter table public.timetable_settings
  drop constraint if exists timetable_settings_classes_per_week_ck,
  add constraint timetable_settings_classes_per_week_ck check (
    jsonb_typeof(classes_per_week) = 'object'
    and coalesce(jsonb_typeof(classes_per_week -> 'theory'), '') = 'object'
    and coalesce(jsonb_typeof(classes_per_week -> 'lab'), '') = 'object'
  );

-- ─── 8. Changes that reach the published routine ───────────────────────────

-- The archive of the published version must show the routine as it was last, so
-- its saved rows are written again after a change. Called only by the functions
-- below.
create or replace function academic_private.refresh_active_snapshot()
returns void
language sql
security definer
set search_path = ''
as $$
  update public.routine_versions v
     set snapshot_rows = live.rows, row_count = live.total
    from (
      select r.routine_version_id, count(*)::int as total,
             jsonb_agg(jsonb_build_object(
               'day', r.day,
               'time_start', to_char(r.time_start, 'HH24:MI:SS'),
               'time_end', to_char(r.time_end, 'HH24:MI:SS'),
               'subject', r.subject, 'subject_code', r.subject_code,
               'teacher_name', r.teacher_name, 'teacher_code', r.teacher_code,
               'teacher_codes', to_jsonb(r.teacher_codes),
               'room', r.room, 'batch', r.batch, 'section', r.section,
               'semester', r.semester, 'is_service', r.is_service
             )) as rows
        from public.routines r
       where r.is_active
       group by r.routine_version_id
    ) live
   where v.id = live.routine_version_id and v.is_active;
$$;
revoke all on function academic_private.refresh_active_snapshot() from public, anon, authenticated;

-- Saves new Course Assignments and hands the same classes over in the published
-- routine. `p_changes` is [{"id", "from", "teacher_code", "teacher_codes", "teacher_name"}].
create or replace function public.appoint_teacher(
  p_board_rows jsonb,
  p_based_on timestamptz,
  p_changes jsonb default '[]'::jsonb,
  p_placeholder text default null
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_board_id uuid;
  v_saved_at timestamptz := clock_timestamp();
  v_classes int;
  v_removed int := 0;
  v_code text := upper(btrim(coalesce(p_placeholder, '')));
begin
  if auth.uid() is null or not public.is_admin() then
    raise exception 'Only an admin may appoint a teacher.' using errcode = '42501';
  end if;
  if p_board_rows is null or jsonb_typeof(p_board_rows) <> 'array' or jsonb_array_length(p_board_rows) = 0 then
    raise exception 'Course Assignments cannot be emptied this way.' using errcode = '22023';
  end if;
  if p_changes is null or jsonb_typeof(p_changes) <> 'array' then
    raise exception 'The class changes must be a list.' using errcode = '22023';
  end if;

  select b.id into v_board_id
    from public.timetable_distribution_boards b
   order by b.updated_at desc
   limit 1
   for update;
  update public.timetable_distribution_boards b
     set rows = p_board_rows, row_count = jsonb_array_length(p_board_rows), updated_at = v_saved_at
   where b.id = v_board_id and b.updated_at = p_based_on;
  if not found then
    raise exception 'Someone saved other changes to Course Assignments after you opened them.'
      using errcode = '40001';
  end if;

  update public.routines r
     set teacher_code = c.teacher_code, teacher_codes = c.teacher_codes, teacher_name = c.teacher_name
    from (
      select (x ->> 'id') as id, (x ->> 'from') as was, nullif(btrim(x ->> 'teacher_code'), '') as teacher_code,
             array(select jsonb_array_elements_text(coalesce(x -> 'teacher_codes', '[]'::jsonb))) as teacher_codes,
             nullif(btrim(x ->> 'teacher_name'), '') as teacher_name
        from jsonb_array_elements(p_changes) x
    ) c
   where r.id::text = c.id and r.is_active and r.teacher_code is not distinct from c.was
     and c.teacher_code is not null;
  get diagnostics v_classes = row_count;
  if v_classes <> jsonb_array_length(p_changes) then
    raise exception 'The published routine changed after you opened it.' using errcode = '40001';
  end if;
  if v_classes > 0 then
    perform academic_private.refresh_active_snapshot();
  end if;

  if v_code <> '' then
    delete from public.timetable_faculty f
     where upper(f.acronym) = v_code and f.to_be_appointed
       and not exists (
         select 1 from jsonb_array_elements(p_board_rows) b,
                jsonb_array_elements_text(coalesce(b -> 'teacherAcronyms', '[]'::jsonb)) t
          where upper(btrim(t)) = v_code
       )
       and not exists (
         select 1 from public.routines r
          where r.is_active and (upper(r.teacher_code) = v_code or v_code = any (r.teacher_codes))
       );
    get diagnostics v_removed = row_count;
  end if;

  return jsonb_build_object('updated_at', v_saved_at, 'classes', v_classes, 'removed', v_removed > 0);
end;
$$;
revoke all on function public.appoint_teacher(jsonb, timestamptz, jsonb, text) from public, anon;
grant execute on function public.appoint_teacher(jsonb, timestamptz, jsonb, text) to authenticated;

-- Saves new slot times and moves the published classes to them.
-- `p_moves` is [{"from_start", "from_end", "to_start", "to_end"}].
create or replace function public.change_slot_times(
  p_periods jsonb,
  p_moves jsonb default '[]'::jsonb
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_classes int;
begin
  if auth.uid() is null or not public.is_admin() then
    raise exception 'Only an admin may change the slot times.' using errcode = '42501';
  end if;
  if p_periods is null or jsonb_typeof(p_periods) <> 'array' or jsonb_array_length(p_periods) = 0 then
    raise exception 'At least one slot is needed.' using errcode = '22023';
  end if;
  if p_moves is null or jsonb_typeof(p_moves) <> 'array' then
    raise exception 'The slot moves must be a list.' using errcode = '22023';
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_moves) m
     where (m ->> 'to_start')::time >= (m ->> 'to_end')::time
  ) then
    raise exception 'A slot must end after it starts.' using errcode = '22023';
  end if;
  if (select count(*) <> count(distinct (m ->> 'from_start')::time) from jsonb_array_elements(p_moves) m) then
    raise exception 'A slot is listed twice.' using errcode = '22023';
  end if;

  update public.timetable_settings s set periods = p_periods where s.id = 1;
  if not found then
    raise exception 'Timetable Settings are missing.' using errcode = 'P0002';
  end if;

  update public.routines r
     set time_start = (m ->> 'to_start')::time, time_end = (m ->> 'to_end')::time
    from jsonb_array_elements(p_moves) m
   where r.is_active
     and r.time_start = (m ->> 'from_start')::time
     and r.time_end = (m ->> 'from_end')::time;
  get diagnostics v_classes = row_count;
  if v_classes > 0 then
    perform academic_private.refresh_active_snapshot();
  end if;
  return jsonb_build_object('classes', v_classes);
end;
$$;
revoke all on function public.change_slot_times(jsonb, jsonb) from public, anon;
grant execute on function public.change_slot_times(jsonb, jsonb) to authenticated;

notify pgrst, 'reload schema';

commit;
