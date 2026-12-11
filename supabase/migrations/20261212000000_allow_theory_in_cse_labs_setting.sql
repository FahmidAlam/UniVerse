-- Additive toggle on timetable_settings controlling whether CSE theory courses
-- may overflow into remaining free slots in CSE lab rooms strictly after all
-- sessional/lab demands are satisfied (false by default).
-- Safe to apply through Supabase Dashboard -> SQL Editor after review.
begin;

alter table public.timetable_settings
  add column if not exists allow_theory_in_cse_labs boolean not null default false;

commit;
