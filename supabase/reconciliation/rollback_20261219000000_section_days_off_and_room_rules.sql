-- Idempotent rollback for 20261219000000_section_days_off_and_room_rules.sql.
-- Loses the days off, batch exclusions and requested rooms stored in the new columns.
begin;

alter table public.section_policies
  drop constraint if exists section_policies_required_off_days_ck,
  drop column if exists required_off_days;

alter table public.timetable_rooms
  drop column if exists excluded_batches_theory,
  drop column if exists excluded_batches_lab;

alter table public.timetable_faculty
  drop column if exists required_rooms_theory,
  drop column if exists required_rooms_lab;

commit;

notify pgrst, 'reload schema';
