-- ROLLBACK — 20261201000000 Course Eligibility Section Rules
-- Run only when intentionally discarding saved preferred/required section rules.
begin;

alter table public.timetable_course_eligibility
  drop constraint if exists timetable_course_eligibility_section_values_check;

alter table public.timetable_course_eligibility
  drop constraint if exists timetable_course_eligibility_section_constraint_mode_check;

alter table public.timetable_course_eligibility
  drop column if exists section_constraint_mode;

alter table public.timetable_course_eligibility
  drop column if exists preferred_sections;

commit;
