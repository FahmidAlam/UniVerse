-- Idempotent rollback for 20261215000000_committee_test_config_enhancements.sql.
begin;

do $$
begin
  if to_regclass('public.catalog_courses') is not null then
    alter table public.catalog_courses
      drop constraint if exists catalog_courses_theory_slot_mode_ck;
    alter table public.catalog_courses
      drop column if exists theory_slot_mode;
  end if;
end $$;

alter table public.timetable_settings
  drop constraint if exists timetable_settings_guest_pending_mode_ck,
  drop column if exists guest_pending_availability_mode,
  drop column if exists low_credit_cse_theory_consecutive;

alter table public.timetable_rooms
  drop constraint if exists timetable_rooms_calendar_pool_ck,
  drop constraint if exists timetable_rooms_booked_slots_ck,
  drop column if exists calendar_pool,
  drop column if exists unavailable_days,
  drop column if exists booked_slots;

alter table public.timetable_faculty
  drop constraint if exists timetable_faculty_pending_availability_mode_ck,
  drop constraint if exists timetable_faculty_preferred_slots_mode_ck,
  drop constraint if exists timetable_faculty_avoided_slots_ck,
  drop column if exists pending_availability_mode,
  drop column if exists preferred_slots_mode,
  drop column if exists avoided_slots;

-- Restore prior employment_type constraint only if no rows currently use 'contractual'
do $$
begin
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public'
      and table_name = 'timetable_faculty'
      and column_name = 'employment_type'
  ) and not exists (
    select 1 from public.timetable_faculty where employment_type = 'contractual'
  ) then
    alter table public.timetable_faculty
      drop constraint if exists timetable_faculty_employment_type_ck;
    alter table public.timetable_faculty
      add constraint timetable_faculty_employment_type_ck
      check (employment_type in ('permanent', 'adjunct', 'guest'));
  end if;
end $$;

commit;
