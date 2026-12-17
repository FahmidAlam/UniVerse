-- ============================================================
-- MIGRATION 20261218000000 — Remove the course eligibility table
-- ============================================================
-- Course Assignments decide who teaches what. Nothing in the repository reads
-- this table any more.
--
-- Run this LAST, after the new website is deployed: the website before it still
-- reads the table. Staging (oqwvxplteqtlrhktsplj) first, then Production.
-- The rows are lost. Rollback (an empty table):
-- supabase/reconciliation/rollback_20261218000000_drop_course_eligibility.sql
-- ============================================================

begin;

drop table if exists public.timetable_course_eligibility;

notify pgrst, 'reload schema';

commit;
