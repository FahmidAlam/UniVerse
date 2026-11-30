-- Additive section-scoped course eligibility rules.
-- Safe to apply through Supabase Dashboard -> SQL Editor after review.
begin;

alter table public.timetable_course_eligibility
  add column if not exists preferred_sections text[] not null default '{}';

alter table public.timetable_course_eligibility
  add column if not exists section_constraint_mode text not null default 'none';

alter table public.timetable_course_eligibility
  drop constraint if exists timetable_course_eligibility_section_constraint_mode_check;

alter table public.timetable_course_eligibility
  add constraint timetable_course_eligibility_section_constraint_mode_check
  check (section_constraint_mode in ('none', 'preferred', 'required'));

alter table public.timetable_course_eligibility
  drop constraint if exists timetable_course_eligibility_section_values_check;

alter table public.timetable_course_eligibility
  add constraint timetable_course_eligibility_section_values_check
  check (
    (section_constraint_mode = 'none' and cardinality(preferred_sections) = 0)
    or
    (section_constraint_mode in ('preferred', 'required') and cardinality(preferred_sections) > 0)
  );

commit;
