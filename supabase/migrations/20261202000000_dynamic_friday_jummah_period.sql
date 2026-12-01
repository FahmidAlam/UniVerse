-- Additive dynamic Friday Jummah period support on timetable_settings.
-- Safe to apply through Supabase Dashboard -> SQL Editor after review.
begin;

alter table public.timetable_settings
  add column if not exists friday_jummah_period integer null;

alter table public.timetable_settings
  drop constraint if exists timetable_settings_friday_jummah_period_check;

alter table public.timetable_settings
  add constraint timetable_settings_friday_jummah_period_check
  check (friday_jummah_period is null or friday_jummah_period between 1 and 12);

update public.timetable_settings
set friday_jummah_period = case when friday_no_p4 then 4 else null end
where friday_jummah_period is null
  and friday_no_p4 is true;

commit;
