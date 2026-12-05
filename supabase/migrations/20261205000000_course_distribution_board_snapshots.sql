-- Additive, idempotent persistence for the Course Eligibility Distribution Board.
-- Stores imported course distribution snapshots so future sessions remember
-- the board without re-uploading, while `timetable_course_eligibility` remains
-- the single source of truth for eligibility rules.
begin;

create table if not exists public.timetable_distribution_boards (
  id uuid primary key default gen_random_uuid(),
  source_name text not null,
  source_hash text,
  sheet_name text,
  row_count integer not null default 0,
  rows jsonb not null default '[]'::jsonb,
  resolved_at timestamptz,
  updated_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists timetable_distribution_boards_updated_idx
  on public.timetable_distribution_boards (updated_at desc);

alter table public.timetable_distribution_boards enable row level security;

drop policy if exists read_all on public.timetable_distribution_boards;
create policy read_all on public.timetable_distribution_boards
  for select using (true);

drop policy if exists admin_write on public.timetable_distribution_boards;
create policy admin_write on public.timetable_distribution_boards
  for all
  using (public.is_admin())
  with check (public.is_admin());

commit;
