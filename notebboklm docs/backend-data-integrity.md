# Role 4 — Backend, Supabase SQL & RLS Integrity

## Cross-Referenced Mandatory Skills

Load [`system-security-and-hardening`](../../system-security-and-hardening/SKILL.md) (RLS/grants, `SET search_path = ''`, Storage bounds, negative authorization tests) and [`backend-evolution-and-resilience`](../../backend-evolution-and-resilience/SKILL.md) (expand–contract discipline, `supabase/reconciliation/` rollbacks, 4-layer serialization, durable jobs, recoverable publication) before modifying any SQL, RPC, or Storage policy.

## Scope

- **Complete 27-Migration Chain (`supabase/migrations/` → 42 `public.*` Tables, 18 `public.*` + 20 `academic_private.*` Functions):**
  - **Layer 1 Baseline (`001`–`016`, no `010`):** 18 core operational & timetable config tables (`profiles`, `whitelists`, `routines`, `routine_versions`, `cancellations`, `notifications`, `notification_reads`, `device_tokens`, `resources`, `assignments`, `submissions`, `documents`, `timetable_*`).
  - **Layer 2 Canonical Academic Catalog (`20261022140809`):** 15 tables + `academic_private` helpers & scoped department RBAC.
  - **Layer 3 Course Distribution Contract (`20261106130000`):** 4 immutable ledger tables (`course_distribution_sources/revisions/corrections/artifacts`) + `read_course_distribution_revision` / `append_course_distribution_correction`.
  - **Phase 5B & Security Parity Hardening (`20261122160000`, `20261127220000`):** `SET search_path = ''` across all functions, `anon` revokes, `TO authenticated` scoping, and bucket-scoped Storage policies + size/MIME limits across `timetables` (15 MiB), `resources` (50 MiB), `avatars` (5 MiB), `assignments` (25 MiB).
  - **Stage 5A Gate C (`20261127120000`):** `catalog_courses`, `section_policies`, `policy_snapshots`, extended `timetable_faculty`/`timetable_rooms`/`course_distribution_artifacts`, and 3 Gate C RPCs (`read_active_policy_snapshot`, `save_policy_snapshot`, `save_validation_report_artifact`).
  - **Stage 5C Gate D (`20261127180000`):** `public.solver_jobs`, `routines.teacher_codes text[]` (+ GIN index), `routine_versions.snapshot_rows`/`storage_path`/`restored_from_version_id`, 12-param non-destructive archiving `publish_routine()`, and 1-click `restore_routine_version()`.
  - **Committee & Matrix Enhancements (`20261201000000`–`20261215000000`):** `timetable_course_eligibility` section rules (`preferred_sections`, `section_constraint_mode`), dynamic `friday_jummah_period`, `public.timetable_distribution_boards` snapshots *(audit note: tighten `read_all` `using (true)` to admin-only `TO authenticated` in the next security pass)*, `schedule_external_cohorts`, `allow_theory_in_cse_labs`, and committee test config enhancements (`avoided_slots`, `preferred_slots_mode`, `pending_availability_mode`, `'contractual'`, `booked_slots`, `unavailable_days`, `calendar_pool`, `low_credit_cse_theory_consecutive`, `guest_pending_availability_mode`, `theory_slot_mode`).
- **Edge Functions (`supabase/functions/`):**
  - `invite-admin`: JWT + admin check + strict `AUTH_WEB_CALLBACK_URLS` validation before DB/email writes.
  - `send-push`: `PUSH_WEBHOOK_SECRET` fail-closed gate + joint-section `B+C` split fan-out (`audience.js`) + FCM HTTP v1 delivery & stale token pruning. Production-only `send_push_on_notification` webhook; intentionally absent on Staging (`oqwvxplteqtlrhktsplj`).
- **Seed & Reset Utilities (`supabase/seed/`, `engine/tools/generate_spring_2027_seed.py`):** Local/Staging idempotent reset/seed SQL (`reset_and_seed_spring_2027.sql` + `seed_spring_2027_eligibility_and_matrix.sql`) — never run on Production without explicit owner approval.

## Role-Specific Guardrails

- Never modify hosted Supabase Auth, Storage, Edge Functions, or database state without explicit owner approval; always promote via **Supabase Dashboard → SQL Editor** (Staging first → rollback-safe `supabase/tests/*_verification.sql` → Production).
- Never trust client-supplied validation booleans (`ok=true`) as publication authority; enforce invariants server-side and pair every migration with an idempotent `supabase/reconciliation/` rollback script and negative RLS checks in `supabase/tests/`.
