-- Additive toggle on timetable_settings controlling whether non-numeric
-- and Retake cohorts taught by CSE faculty are actively scheduled with
-- slots and rooms (true) or only mark the CSE teacher busy (false, default).
-- Safe to apply through Supabase Dashboard -> SQL Editor after review.
begin;

alter table public.timetable_settings
  add column if not exists schedule_external_cohorts boolean not null default false;

commit;
