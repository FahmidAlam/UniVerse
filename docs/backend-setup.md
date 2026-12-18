# Backend Baseline & Verification Reference

> **Permanent Constraint — No Supabase CLI in Agent Workflows:**
> Never recommend, install, or use **Supabase CLI** during local development or agent tasks. All hosted database inspection and verification must use the connected Supabase integration (read-only) or exact SQL queries executed by the owner in **Supabase Dashboard → SQL Editor**.
> *(References to `Supabase CLI 2.121.0` and `tool/task1_local_checks.py` below apply strictly to the isolated GitHub Actions `local-database` CI job and historical Task 1/2 local verification.)*

---

## 1. Active Schema & Complete 27-Migration Chain (`42` `public.*` Tables)

For exhaustive table schemas, RLS matrices, functions, and environment diffs, see [`docs/backend/01_SUPABASE_DATABASE_AND_SECURITY_ARCHITECTURE.md`](backend/01_SUPABASE_DATABASE_AND_SECURITY_ARCHITECTURE.md). For owner-gated promotion checklists, see [`docs/deployment/PHASE_4A1_AND_5B_SQL_PROMOTION_RUNBOOK.md`](deployment/PHASE_4A1_AND_5B_SQL_PROMOTION_RUNBOOK.md).

- **Layer 1 Baseline (`supabase/migrations/001`–`016`, no `010`):** 18 core operational & timetable config tables. Not a fresh-install replay chain (`supabase/config.toml` sets `[db.migrations] enabled = false`); clean local rebuilds start from `supabase/reconciliation/20261021214512_reconstructed_baseline.sql`.
- **Layer 2 Canonical Academic Catalog (`20261022140809_academic_catalog.sql`):** 15 tables (`departments`, `academic_calendars`, `academic_years`, `programs`, `academic_terms`, `cohorts`, `student_groups`, `cohort_terms`, `scheduling_scopes`, `department_memberships`, `group_aliases`, `group_alias_members`, `routine_group_links`, `academic_mapping_batches`, `academic_mapping_quarantine`) + `academic_private` helpers & scoped RBAC.
- **Layer 3 Course Distribution Contract (`20261106130000_course_distribution_contract.sql`):** 4 immutable ledger tables (`course_distribution_sources/revisions/corrections/artifacts`) + `read_course_distribution_revision` & 8-param `append_course_distribution_correction` (`SQLSTATE 40001`).
- **Phase 5B & Security Parity Hardening (`20261122160000_phase_5b_rls_and_storage_hardening.sql`, `20261127220000_supabase_security_and_parity_hardening.sql`):** `SET search_path = ''` on all functions, `anon` revokes, `TO authenticated` scoping, and bucket-scoped Storage write policies + MIME/size limits across all 4 buckets (`timetables` 15 MiB, `resources` 50 MiB, `avatars` 5 MiB, `assignments` 25 MiB).
- **Stage 5A Gate C (`20261127120000_stage_5a_gate_c_catalogs_and_policy.sql`):** `catalog_courses`, `section_policies`, `policy_snapshots`, extended `timetable_faculty` / `timetable_rooms` / `course_distribution_artifacts`, and Gate C RPCs (`read_active_policy_snapshot`, `save_policy_snapshot`, `save_validation_report_artifact`).
- **Stage 5C Gate D (`20261127180000_stage_5c_gate_d_durable_jobs_and_archiving_publish.sql`):** `public.solver_jobs`, `routines.teacher_codes text[]` (+ GIN index), `routine_versions.snapshot_rows`/`storage_path`/`restored_from_version_id`, 12-param non-destructive archiving `publish_routine()`, and 1-click `restore_routine_version()`.
- **Committee Matrix & Eligibility Extensions (`20261201000000`–`20261215000000`):**
  - `20261201000000_course_eligibility_section_rules.sql` (`preferred_sections text[]`, `section_constraint_mode`; the table is dropped by `20261218000000`)
  - `20261202000000_dynamic_friday_jummah_period.sql` (`timetable_settings.friday_jummah_period`)
  - `20261205000000_course_distribution_board_snapshots.sql` (`public.timetable_distribution_boards` snapshots)
  - `20261206000000_schedule_external_cohorts_setting.sql` (`timetable_settings.schedule_external_cohorts`)
  - `20261212000000_allow_theory_in_cse_labs_setting.sql` (`timetable_settings.allow_theory_in_cse_labs`)
  - `20261215000000_committee_test_config_enhancements.sql` (faculty `avoided_slots`, `preferred_slots_mode`, `pending_availability_mode`, `'contractual'`; room `booked_slots`, `unavailable_days`, `calendar_pool`; settings `low_credit_cse_theory_consecutive`, `guest_pending_availability_mode`; `catalog_courses.theory_slot_mode`).
  - `20261219000000_section_days_off_and_room_rules.sql` (`section_policies.required_off_days`; room `excluded_batches_theory`, `excluded_batches_lab`; faculty `required_rooms_theory`, `required_rooms_lab`)

---

## 2. Hosted Verification, Rollback & Seed Workflow

1. **Read-Only Introspection:** Run [`supabase/diagnostics.sql`](../supabase/diagnostics.sql) in **Supabase Dashboard → SQL Editor** for a single JSONB audit of tables, RLS status, columns, policies, FKs, functions, triggers, and Storage buckets.
2. **Rollback-Safe RLS & Security Verification Suites (`BEGIN ... ROLLBACK` — zero persistent rows):**
   - `supabase/tests/phase_5b_rls_hardening_verification.sql`
   - `supabase/tests/stage_5a_gate_c_rls_verification.sql`
   - `supabase/tests/stage_5c_gate_d_rls_verification.sql`
   - `supabase/tests/supabase_security_and_parity_verification.sql`
3. **Idempotent Rollback Scripts:** Stored in `supabase/reconciliation/rollback_*.sql` (covering Phase 5B, Stage 5A, Stage 5C, Security Parity, and Dec 2026 migrations).
4. **Staging/Local Clean Reset & Seed Scripts (`supabase/seed/`):**
   - `supabase/seed/private/clean_start_spring_2027_part_*.sql` (kept out of Git; replaces all semester data). Staging first; on Production only by the owner, after a backup.
5. **Edge Function Tests (Deno):**
   ```powershell
   deno test supabase/functions/send-push/webhook_auth_test.js supabase/functions/send-push/audience_test.js
   deno test supabase/functions/invite-admin/callback_policy_test.js supabase/functions/invite-admin/handler_test.js
   ```

---

## 3. Automated CI Local Database Verifier (`tool/task1_local_checks.py`)

`.github/workflows/validate.yml` (`local-database` job) runs `python tool/task1_local_checks.py --task2` inside a disposable GitHub-hosted Docker environment (zero hosted credentials or secrets):
- Strips all `SUPABASE_*`, `PG*`, `DATABASE_URL`, and `DOCKER_*` env vars and refuses linked directories.
- Reconstructs the public schema twice from `supabase/reconciliation/001..005`, verifies `vector` `0.8.2` parity, runs pgTAP suites (`baseline.test.sql`, `academic_domain.test.sql`, `course_distribution_contract.test.sql`, `course_distribution_authorization.test.sql`), verifies the 795-row sanitized fixture checksum (`MD5 07da7d69a5d0b0dd816133f41716eae7`), and round-trips `academic_catalog()` JSON through `engine/domain.py::AcademicCatalog.from_map`.

---

## 4. Preserved Task 1 / Task 2 Historical Bootstrap Notes (22 October 2026)

- The original Task 1/2 reconciliation baseline (`20261021214512_reconstructed_baseline.sql`) established the 18-table reconstructed snapshot, 795-row sanitized fixture (`task2-backfill-status.json`), and isolated Staging isolation (`oqwvxplteqtlrhktsplj`, zero `send_push_on_notification` webhook).
- Subsequent migrations (`20261122160000`–`20261215000000`) remediated all legacy Storage/RLS gaps, deployed `invite-admin` & `send-push` (with `B+C` split fan-out) to Production, added Gate C/D & Committee Matrix tables/columns, and pruned legacy Flutter Web (`web/`, `lib/features/admin/`). Note that unused Dart constant `AppConstants.bucketSubmissions = 'submissions'` remains a documented benign constant drift vs. deployed bucket `assignments`.
