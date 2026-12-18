-- ============================================================
-- MIGRATION 20261219000000 — Required Days Off & Room Rules
-- ============================================================
-- Strictly additive and safe to run more than once. Deletes nothing.
-- Run in Supabase Dashboard -> SQL Editor: Staging (oqwvxplteqtlrhktsplj)
-- first, then supabase/tests/section_days_off_and_room_rules_verification.sql.
-- Rollback: supabase/reconciliation/rollback_20261219000000_section_days_off_and_room_rules.sql
--
-- Adds five lists. An empty list means the rule does not apply, so nothing
-- changes until an admin fills one in:
--   1. Sections: days that must stay free, every week (SEC-10).
--   2. Rooms: batches that may not use the room, separately for theory and
--      labs (RM-10).
--   3. Faculty: the only rooms a teacher's classes may use, separately for
--      theory and labs (RM-11).
--
-- The tables keep their row level security and grants; both already cover
-- every column.
-- ============================================================

begin;

alter table public.section_policies
  add column if not exists required_off_days text[] not null default '{}';

comment on column public.section_policies.required_off_days is
  'Days on which this section never has class (SEC-10). Unlike avoid_days, never given up.';

alter table public.section_policies
  drop constraint if exists section_policies_required_off_days_ck,
  add constraint section_policies_required_off_days_ck check (
    required_off_days <@ array['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday']::text[]
    and cardinality(required_off_days) <= 5
    -- A day is either required off or only avoided, never both.
    and not required_off_days && avoid_days
  );

alter table public.timetable_rooms
  add column if not exists excluded_batches_theory text[] not null default '{}',
  add column if not exists excluded_batches_lab text[] not null default '{}';

comment on column public.timetable_rooms.excluded_batches_theory is
  'Batches whose theory classes never use this room (RM-10).';
comment on column public.timetable_rooms.excluded_batches_lab is
  'Batches whose lab classes never use this room (RM-10).';

alter table public.timetable_faculty
  add column if not exists required_rooms_theory text[] not null default '{}',
  add column if not exists required_rooms_lab text[] not null default '{}';

comment on column public.timetable_faculty.required_rooms_theory is
  'The only rooms for this teacher''s theory classes (RM-11). Empty means normal rooms.';
comment on column public.timetable_faculty.required_rooms_lab is
  'The only rooms for this teacher''s lab classes (RM-11). Empty means normal rooms.';

commit;

notify pgrst, 'reload schema';
