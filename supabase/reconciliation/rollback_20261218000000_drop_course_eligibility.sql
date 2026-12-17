-- Rollback for 20261218000000_drop_course_eligibility.sql.
-- Brings the table back empty; the deleted rows cannot be recovered from here.
begin;

create table if not exists public.timetable_course_eligibility (
  id                      uuid primary key default gen_random_uuid(),
  acronym                 text not null,
  course_code             text not null,
  is_eligible             boolean not null default true,
  priority                int,
  preferred_sections      text[] not null default '{}',
  section_constraint_mode text not null default 'none',
  created_at              timestamptz not null default now(),
  updated_at              timestamptz not null default now(),
  constraint timetable_course_eligibility_unique unique (acronym, course_code)
);

alter table public.timetable_course_eligibility enable row level security;
revoke all on table public.timetable_course_eligibility from anon;

drop policy if exists admin_only on public.timetable_course_eligibility;
create policy admin_only on public.timetable_course_eligibility
  for all to authenticated
  using (public.is_admin())
  with check (public.is_admin());

notify pgrst, 'reload schema';

commit;
