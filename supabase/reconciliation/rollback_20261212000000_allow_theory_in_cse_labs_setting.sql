-- Idempotent rollback for 20261212000000_allow_theory_in_cse_labs_setting.sql.
begin;

alter table public.timetable_settings
  drop column if exists allow_theory_in_cse_labs;

commit;
