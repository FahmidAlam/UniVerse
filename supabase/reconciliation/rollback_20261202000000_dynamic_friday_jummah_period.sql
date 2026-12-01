-- ROLLBACK — 20261202000000 Dynamic Friday Jummah Period
-- Run only when intentionally reverting friday_jummah_period on timetable_settings.
begin;

alter table public.timetable_settings
  drop constraint if exists timetable_settings_friday_jummah_period_check;

alter table public.timetable_settings
  drop column if exists friday_jummah_period;

commit;
