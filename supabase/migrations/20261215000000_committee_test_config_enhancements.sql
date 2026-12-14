-- ============================================================
-- MIGRATION 20261215000000 — Committee Test Configuration Enhancements
-- ============================================================
-- Strictly additive & idempotent (Expand-Contract).
-- Safe to apply via Supabase Dashboard -> SQL Editor on Staging
-- (oqwvxplteqtlrhktsplj) prior to Production promotion (yxqyrjyzxitrgkhgauli).
--
-- Adds:
--   1. Faculty: avoided_slots, preferred_slots_mode (soft/strict),
--      pending_availability_mode (inherit/strict_whitelist/open_until_declared),
--      and 'contractual' in employment_type.
--   2. Rooms: booked_slots, unavailable_days, calendar_pool (all/bi_semester/tri_semester).
--   3. Settings: low_credit_cse_theory_consecutive, guest_pending_availability_mode.
--   4. Catalog Courses: theory_slot_mode (default/consecutive_pair/single_slot).
-- ============================================================

begin;

-- ─── 1. Faculty Extensions (R4, R5, R8, R9, Contractual & Pending Guest) ───

alter table public.timetable_faculty
  add column if not exists avoided_slots jsonb not null default '[]'::jsonb,
  add column if not exists preferred_slots_mode text not null default 'soft',
  add column if not exists pending_availability_mode text not null default 'inherit';

do $$
begin
  -- Expand employment_type check constraint to include 'contractual'
  if exists (
    select 1 from pg_constraint
    where conname = 'timetable_faculty_employment_type_ck'
      and conrelid = 'public.timetable_faculty'::regclass
  ) then
    alter table public.timetable_faculty
      drop constraint timetable_faculty_employment_type_ck;
  end if;

  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public'
      and table_name = 'timetable_faculty'
      and column_name = 'employment_type'
  ) then
    alter table public.timetable_faculty
      add constraint timetable_faculty_employment_type_ck
      check (employment_type in ('permanent', 'adjunct', 'contractual', 'guest'));
  end if;

  if not exists (
    select 1 from pg_constraint
    where conname = 'timetable_faculty_avoided_slots_ck'
      and conrelid = 'public.timetable_faculty'::regclass
  ) then
    alter table public.timetable_faculty
      add constraint timetable_faculty_avoided_slots_ck
      check (jsonb_typeof(avoided_slots) = 'array');
  end if;

  if not exists (
    select 1 from pg_constraint
    where conname = 'timetable_faculty_preferred_slots_mode_ck'
      and conrelid = 'public.timetable_faculty'::regclass
  ) then
    alter table public.timetable_faculty
      add constraint timetable_faculty_preferred_slots_mode_ck
      check (preferred_slots_mode in ('soft', 'strict'));
  end if;

  if not exists (
    select 1 from pg_constraint
    where conname = 'timetable_faculty_pending_availability_mode_ck'
      and conrelid = 'public.timetable_faculty'::regclass
  ) then
    alter table public.timetable_faculty
      add constraint timetable_faculty_pending_availability_mode_ck
      check (pending_availability_mode in ('inherit', 'strict_whitelist', 'open_until_declared'));
  end if;
end $$;

-- ─── 2. Room & Lab Booked Slots, Unavailable Days & Calendar Pool (R10/R11/R14) ─

alter table public.timetable_rooms
  add column if not exists booked_slots jsonb not null default '[]'::jsonb,
  add column if not exists unavailable_days text[] not null default '{}',
  add column if not exists calendar_pool text not null default 'all';

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'timetable_rooms_booked_slots_ck'
      and conrelid = 'public.timetable_rooms'::regclass
  ) then
    alter table public.timetable_rooms
      add constraint timetable_rooms_booked_slots_ck
      check (jsonb_typeof(booked_slots) = 'array');
  end if;

  if not exists (
    select 1 from pg_constraint
    where conname = 'timetable_rooms_calendar_pool_ck'
      and conrelid = 'public.timetable_rooms'::regclass
  ) then
    alter table public.timetable_rooms
      add constraint timetable_rooms_calendar_pool_ck
      check (calendar_pool in ('all', 'bi_semester', 'tri_semester'));
  end if;
end $$;

-- ─── 3. Timetable Settings Extensions (R13 2-Credit Mode & Pending Guest Policy) ─

alter table public.timetable_settings
  add column if not exists low_credit_cse_theory_consecutive boolean not null default true,
  add column if not exists guest_pending_availability_mode text not null default 'strict_whitelist';

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'timetable_settings_guest_pending_mode_ck'
      and conrelid = 'public.timetable_settings'::regclass
  ) then
    alter table public.timetable_settings
      add constraint timetable_settings_guest_pending_mode_ck
      check (guest_pending_availability_mode in ('strict_whitelist', 'open_until_declared'));
  end if;
end $$;

-- ─── 4. Catalog Courses Per-Course R13 Theory Slot Mode Override ───────────

do $$
begin
  if to_regclass('public.catalog_courses') is not null then
    alter table public.catalog_courses
      add column if not exists theory_slot_mode text not null default 'default';

    if not exists (
      select 1 from pg_constraint
      where conname = 'catalog_courses_theory_slot_mode_ck'
        and conrelid = 'public.catalog_courses'::regclass
    ) then
      alter table public.catalog_courses
        add constraint catalog_courses_theory_slot_mode_ck
        check (theory_slot_mode in ('default', 'consecutive_pair', 'single_slot'));
    end if;
  end if;
end $$;

commit;
