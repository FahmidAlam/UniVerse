-- Idempotent rollback for 20261217000000_routine_committee_rules.sql.
-- Loses the values stored in the new columns and any unfinished solver input.
begin;

drop function if exists public.change_slot_times(jsonb, jsonb);
drop function if exists public.appoint_teacher(jsonb, timestamptz, jsonb, text);
drop function if exists academic_private.refresh_active_snapshot();

alter table public.timetable_settings
  drop constraint if exists timetable_settings_classes_per_week_ck,
  drop column if exists match_room_sizes,
  drop column if exists classes_per_week;
comment on column public.timetable_settings.weeks_in_term is null;
comment on column public.timetable_settings.fixed_sessions_per_week is null;
alter table public.timetable_faculty drop column if exists to_be_appointed;
alter table public.catalog_courses drop column if exists is_special;

drop table if exists public.solver_job_inputs;

alter table public.solver_jobs
  drop column if exists input_fingerprint,
  drop column if exists can_resume,
  drop column if exists resume_count;

alter table public.timetable_settings
  drop constraint if exists timetable_settings_semester_review_ck,
  drop column if exists semester_review;

comment on table public.timetable_distribution_boards is null;
-- Access stays limited to admins on purpose: the earlier rule let anyone with
-- the public key read it, and no client depends on that.
comment on column public.timetable_faculty.dept is null;
comment on column public.timetable_faculty.courses is null;

-- The earlier constraint knows only soft and strict.
alter table public.timetable_faculty
  drop constraint if exists timetable_faculty_preferred_slots_mode_ck;
update public.timetable_faculty
   set preferred_slots_mode = case preferred_slots_mode when 'strict_days' then 'strict' else 'soft' end
 where preferred_slots_mode in ('inherit', 'strict_days');
alter table public.timetable_faculty
  alter column preferred_slots_mode set default 'soft',
  add constraint timetable_faculty_preferred_slots_mode_ck
    check (preferred_slots_mode in ('soft', 'strict')),
  drop constraint if exists timetable_faculty_max_classes_per_day_ck,
  drop column if exists max_classes_per_day,
  drop column if exists employment_type_confirmed,
  drop constraint if exists timetable_faculty_employment_dept_ck,
  drop column if exists employment_dept,
  drop column if exists education_dept,
  drop column if exists education_degree,
  drop column if exists education_institution;

alter table public.catalog_courses
  drop constraint if exists catalog_courses_lab_layout_ck,
  drop column if exists lab_layout,
  drop column if exists fixed_rooms;

drop trigger if exists section_policies_sync_batch_calendar on public.section_policies;
drop trigger if exists section_policies_inherit_batch_calendar on public.section_policies;
drop function if exists academic_private.sync_batch_calendar();
drop function if exists academic_private.inherit_batch_calendar();

alter table public.section_policies
  drop constraint if exists section_policies_avoid_day_rank_ck,
  drop constraint if exists section_policies_avoid_days_ck,
  drop column if exists avoid_day_rank,
  drop column if exists avoid_days;

notify pgrst, 'reload schema';

commit;
