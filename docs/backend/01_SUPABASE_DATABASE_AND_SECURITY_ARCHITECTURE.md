# 01 — Supabase Database & Security Architecture

**Primary Sources:** `supabase/reconciliation/20261021214512_reconstructed_baseline.sql`, `supabase/migrations/001`–`016` (no `010`), `20261022140809_academic_catalog.sql`, `20261106130000_course_distribution_contract.sql`, `20261122160000_phase_5b_rls_and_storage_hardening.sql`, `20261127120000_stage_5a_gate_c_catalogs_and_policy.sql`, `20261127180000_stage_5c_gate_d_durable_jobs_and_archiving_publish.sql`, `20261127220000_supabase_security_and_parity_hardening.sql`, `20261201000000_course_eligibility_section_rules.sql`, `20261202000000_dynamic_friday_jummah_period.sql`, `20261205000000_course_distribution_board_snapshots.sql`, `20261206000000_schedule_external_cohorts_setting.sql`, `20261212000000_allow_theory_in_cse_labs_setting.sql`, `20261215000000_committee_test_config_enhancements.sql`, `supabase/functions/invite-admin/`, `supabase/functions/send-push/`.

> **Repository Contract vs. Hosted Promotion State:** This document reflects the **complete canonical repository schema (`42` `public.*` tables across `27` SQL migrations, `18` `public.*` + `20` `academic_private.*` functions)** `[VERIFIED: Repo Source]`. Hosted Staging (`oqwvxplteqtlrhktsplj`) and Production (`yxqyrjyzxitrgkhgauli`) are promoted owner-gated via **Supabase Dashboard → SQL Editor**; confirm which migrations are live on any target project with read-only `supabase/diagnostics.sql` and rollback-safe `supabase/tests/*_verification.sql`. Secret values (`AUTH_WEB_CALLBACK_URLS`, `PUSH_WEBHOOK_SECRET`, `FCM_SERVICE_ACCOUNT`) remain `[UNVERIFIED: External Dashboard]`.

---

## 1. Schema Layers & Complete Table Inventory (`42` Tables + `academic_private`)

`[VERIFIED: Repo Source]`

UniVerse's PostgreSQL 17 database is organized in **five additive public-schema layers** (`18 + 15 + 4 + 3 + 2 = 42` tables in `public`) plus one isolated security-helper schema (`academic_private`, `20` functions, `0` tables), alongside `public.vector` (`pgvector` `0.8.2` locally / `0.8.x` hosted) and `pgcrypto` (`extensions.digest`). Zero SQL `VIEW`s or custom Postgres `ENUM` types exist — domain enumerations are enforced via `CHECK` constraints.

> **Provisioning Governance:** Historical incremental files `supabase/migrations/001`–`016` (no `010`) are **not** a fresh-install replay chain (`supabase/config.toml` sets `[db.migrations] enabled = false`). Clean local rebuilds start from `supabase/reconciliation/20261021214512_reconstructed_baseline.sql`, followed chronologically by `20261022140809` through `20261215000000`. All developer/owner hosted operations use **Supabase Dashboard → SQL Editor** (never Supabase CLI).

### 1.1 Entity-Relationship Overview (Mermaid ER Diagram)

```mermaid
erDiagram
    %% Layer 1: Core Baseline (18 tables)
    profiles ||--o{ assignments : "teacher_id"
    profiles ||--o{ submissions : "student_id"
    assignments ||--o{ submissions : "assignment_id"
    profiles ||--o{ cancellations : "cancelled_by"
    routines ||--o{ cancellations : "routine_id"
    profiles ||--o{ notifications : "sent_by"
    notifications ||--o{ notification_reads : "notification_id"
    profiles ||--o{ resources : "uploaded_by"
    profiles ||--o{ timetable_runs : "created_by"
    routine_versions ||--o{ routines : "routine_version_id"
    routine_versions ||--o{ routine_versions : "restored_from_version_id"
    profiles ||--o{ routines : "teacher_id (nullable)"

    %% Layer 2: Academic Catalog (15 tables)
    departments ||--o{ programs : "department_id"
    academic_calendars ||--o{ academic_years : "calendar_id"
    academic_calendars ||--o{ programs : "calendar_id"
    academic_years ||--o{ academic_terms : "academic_year_id"
    programs ||--o{ cohorts : "program_id"
    cohorts ||--o{ student_groups : "cohort_id"
    cohorts ||--o{ cohort_terms : "cohort_id"
    academic_terms ||--o{ cohort_terms : "term_id"
    departments ||--o{ scheduling_scopes : "department_id"
    programs ||--o{ scheduling_scopes : "program_id"
    academic_terms ||--o{ scheduling_scopes : "term_id"
    departments ||--o{ department_memberships : "department_id"
    cohorts ||--o{ group_aliases : "cohort_id"
    group_aliases ||--|{ group_alias_members : "alias_id"
    student_groups ||--o{ group_alias_members : "group_id"
    routines ||--o{ routine_group_links : "routine_id"
    student_groups ||--o{ routine_group_links : "group_id"
    routines ||--o{ academic_mapping_quarantine : "routine_id"
    departments ||--o{ timetable_faculty : "home_department_id"
    scheduling_scopes ||--o{ routines : "scheduling_scope_id"
    timetable_faculty ||--o{ routines : "faculty_id"
    timetable_rooms ||--o{ routines : "room_id"

    %% Layer 3: Course Distribution Contract (4 tables)
    scheduling_scopes ||--o{ course_distribution_sources : "scheduling_scope_id"
    course_distribution_sources ||--o{ course_distribution_revisions : "source_id"
    course_distribution_revisions ||--o{ course_distribution_revisions : "parent_revision_id"
    course_distribution_revisions ||--o{ course_distribution_corrections : "revision_id"
    course_distribution_revisions ||--o{ course_distribution_artifacts : "revision_id"

    %% Layer 4 & 5: Gate C Catalogs/Policy (3) + Gate D Solver Jobs & Boards (2)
    departments ||--o{ catalog_courses : "department_id"
    cohorts ||--o{ section_policies : "cohort_id"
    student_groups ||--o{ section_policies : "student_group_id"
    scheduling_scopes ||--o{ policy_snapshots : "scheduling_scope_id"
    course_distribution_revisions ||--o{ policy_snapshots : "revision_id"
    policy_snapshots ||--o{ course_distribution_artifacts : "policy_snapshot_id"
    scheduling_scopes ||--o{ solver_jobs : "scheduling_scope_id"
    course_distribution_revisions ||--o{ solver_jobs : "revision_id"
    policy_snapshots ||--o{ solver_jobs : "policy_snapshot_id"
    policy_snapshots ||--o{ routine_versions : "policy_snapshot_id"
```

### 1.2 Layer 1 — Core Application Baseline (`18` Tables in `public`, Including Additive Extensions)

`[VERIFIED: Repo Source]` (`20261021214512_reconstructed_baseline.sql` + additive columns through `20261215000000`)

> **Canonical Column Names (Avoid Legacy Drift):** `profiles` uses **`name`** (not `full_name`), `notifications` uses **`sent_by`** (not `created_by`), `device_tokens` PK is **`token (text)`**, `notification_reads` PK is **`(user_id, notification_id)`**, and `cancellations` uses **`routine_id`, `class_date`, `subject`, `day`, `time_start`** (with `ON DELETE SET NULL`).

| # | Table | PK | Key Foreign Keys & Indexes | Columns (Baseline + Additive Migrations) |
| :--- | :--- | :--- | :--- | :--- |
| 1 | `profiles` | `id (uuid)` | `id -> auth.users(id) ON DELETE CASCADE`; L2 FKs (`department_id`, `program_id`, `cohort_id`, `student_group_id`, `faculty_id`) | `id, email, role ('student'\|'teacher'\|'admin'), name, avatar_url, batch, section, semester, student_id, teacher_code, designation, department, courses (text[]), created_at` + L2 links |
| 2 | `whitelists` | `email (text)` | `CHECK (role IN ('student','teacher','admin'))` | `email, role, name, teacher_code, batch, section, semester, department, designation` |
| 3 | `routines` | `id (uuid)` | `routine_version_id -> routine_versions(id) ON DELETE CASCADE`; `teacher_id -> profiles(id) ON DELETE SET NULL`; L2 links; `routines_teacher_codes_gin_idx` (GIN) | `id, day, time_start (time), time_end (time), subject, subject_code, teacher_id, room, batch, section, semester (int), is_active (bool), teacher_name, teacher_code, teacher_codes (text[] default '{}')` *(5C)*, `routine_version_id, is_service (bool)` + L2 links |
| 4 | `routine_versions` | `id (uuid)` | `published_by -> auth.users(id)`; `restored_from_version_id -> routine_versions(id)`; scoped & global partial active unique indexes (`20261127180000`) | `id, semester_label, source ('engine'\|'upload'\|'manual'\|'rollback'), is_active, row_count, stats (jsonb), validation (jsonb), notes, published_at, published_by, created_at` + *(5C)* `scheduling_scope_id, revision_id, revision_version, policy_snapshot_id, storage_path, snapshot_rows (jsonb), restored_from_version_id` |
| 5 | `timetable_rooms` | `id (uuid)` | `UNIQUE (name)`; `CHECK (capacity > 0)` | `id, name, building, is_lab, is_gallery, capacity, is_active, dept, campus, features (text[])` + *(5A)* `room_pool_role ('general'\|'cse_lab'\|'ecl_lab'\|'physics_lab'\|'gallery'\|'other'), available_slots (jsonb)` + *(20261215)* `booked_slots (jsonb), unavailable_days (text[]), calendar_pool ('all'\|'bi_semester'\|'tri_semester')` + *(20261219)* `excluded_batches_theory (text[]), excluded_batches_lab (text[])` |
| 6 | `timetable_faculty` | `id (uuid)` | `UNIQUE (acronym)`; `home_department_id -> departments(id)` | `id, acronym, full_name, dept, designation, off_days (text[]), is_active, courses (text[]), home_department_id` + *(5A)* `employment_type ('permanent'\|'adjunct'\|'contractual'\|'guest'), allow_three_off_days, is_sust_adjunct, external_blocked_slots (jsonb), available_slots (jsonb), preferred_slots (jsonb)` + *(20261215)* `avoided_slots (jsonb), preferred_slots_mode ('soft'\|'strict'), pending_availability_mode ('inherit'\|'strict_whitelist'\|'open_until_declared')` + *(20261219)* `required_rooms_theory (text[]), required_rooms_lab (text[])` |
| 7 | `timetable_settings` | `id (int)` | Singleton `CHECK (id = 1)`; `weeks_in_term BETWEEN 1 AND 52`; `fixed_sessions_per_week BETWEEN 0 AND 7` | `id, semester_label, periods (jsonb), friday_no_p4 (bool), service_scope (text), weights (jsonb), working_days (text[]), weeks_in_term (int), blocked_periods (jsonb), online_periods (jsonb), allow_online_periods (bool), excluded_periods (jsonb), semester_map (jsonb), fixed_sessions_per_week (int)` + *(20261202)* `friday_jummah_period (int 1..12)` + *(20261206)* `schedule_external_cohorts (bool)` + *(20261212)* `allow_theory_in_cse_labs (bool)` + *(20261215)* `low_credit_cse_theory_consecutive (bool), guest_pending_availability_mode ('strict_whitelist'\|'open_until_declared')` |
| 8 | `timetable_course_eligibility` *(dropped by `20261218000000`)* | `id (uuid)` | `UNIQUE (acronym, course_code)`; `priority > 0`; paired `section_constraint_mode` / `preferred_sections` check (`20261201`) | `id, acronym, course_code, is_eligible (bool), priority (int), preferred_sections (text[] default '{}'), section_constraint_mode ('none'\|'preferred'\|'required'), created_at, updated_at` |
| 9 | `timetable_runs` | `id (uuid)` | `created_by -> profiles(id)` | `id, semester_label, file_path, stats (jsonb), validation (jsonb), status, row_count, created_by, created_at` |
| 10 | `timetable_courses` | `id (uuid)` | `UNIQUE (code, batch, section)` | `id, code, title, batch, section, dept, is_lab, file_teacher, assigned_teacher, updated_at` *(legacy unused table; superseded by `catalog_courses`)* |
| 11 | `cancellations` | `id (uuid)` | `routine_id -> routines(id) ON DELETE SET NULL`; `cancelled_by -> profiles(id) ON DELETE SET NULL`; `UNIQUE (routine_id, class_date)` | `id, routine_id, cancelled_by, reason, created_at, class_date (date), batch, section, subject, day, time_start` *(published on `supabase_realtime`)* |
| 12 | `notifications` | `id (uuid)` | `sent_by -> profiles(id) ON DELETE SET NULL`; `CHECK (type IN ('university','class_cancel','room_change','test_reminder','assignment','exam'))` | `id, title, body, type, sent_by, target_role, target_batch, target_section, created_at` |
| 13 | `notification_reads` | `(user_id, notification_id)` | `user_id -> auth.users(id) ON DELETE CASCADE`; `notification_id -> notifications(id) ON DELETE CASCADE` | `user_id, notification_id, read_at` |
| 14 | `resources` | `id (uuid)` | `uploaded_by -> profiles(id) ON DELETE SET NULL` | `id, title, category, semester (int), subject_code, drive_link, file_url, uploaded_by, created_at` |
| 15 | `assignments` | `id (uuid)` | `teacher_id -> profiles(id) ON DELETE CASCADE` | `id, title, description, subject_code, teacher_id, batch, section, deadline (timestamptz), created_at` |
| 16 | `submissions` | `id (uuid)` | `assignment_id -> assignments(id) ON DELETE CASCADE`; `student_id -> profiles(id) ON DELETE CASCADE` | `id, assignment_id, student_id, file_url, submitted_at, is_late (bool)` |
| 17 | `documents` | `id (uuid)` | HNSW index `documents_embedding_idx USING hnsw (embedding vector_cosine_ops)` | `id, content, embedding (vector(768)), category` |
| 18 | `device_tokens` | `token (text)` | `user_id -> auth.users(id) ON DELETE CASCADE`; `idx_device_tokens_user` | `token, user_id, platform (default 'android'), updated_at` |

### 1.3 Layer 2 — Canonical Academic Catalog (`15` Tables, `20261022140809`)

Tables `19`–`33`: `departments`, `academic_calendars`, `academic_years`, `programs`, `academic_terms`, `cohorts`, `student_groups`, `cohort_terms`, `scheduling_scopes`, `department_memberships` (`capabilities <@ ARRAY['read_catalog','manage_catalog','import','edit_draft','review','approve','publish','manage_policy']`), `group_aliases`, `group_alias_members`, `routine_group_links`, `academic_mapping_batches`, `academic_mapping_quarantine`. Protected by 10 `keep_identity()` triggers, calendar-match triggers, and deferrable `alias_members_required` constraint triggers.

### 1.4 Layer 3 — Track 2 Course Distribution Contract (`4` Tables, `20261106130000`)

Tables `34`–`37`:
- `course_distribution_sources` (immutable SHA-256 `source_bytes` verified via `extensions.digest`).
- `course_distribution_revisions` (partial unique `course_distribution_one_accepted_revision`, monotonic `revision_version` guard).
- `course_distribution_corrections` (immutable cell overlays `row >= 6`, `col A..L`, auto-invalidating downstream artifacts).
- `course_distribution_artifacts` (`artifact_kind IN ('normalized_input','validation_report','generation_output')`; extended in `20261127120000` with `policy_snapshot_id`, `payload`, `summary`, `has_blockers`, `computed_by`, `updated_at`).

### 1.5 Layer 4 & Layer 5 — Gate C Catalogs/Policy, Gate D Solver Jobs & Distribution Boards (`5` Tables)

| # | Table | Migration | Key Columns & Constraints |
| :--- | :--- | :--- | :--- |
| 38 | `catalog_courses` | `20261127120000`, `20261215000000` | `id, code` (unique normalized via `label_key`), `title, department_id, dept_code, credit (0..12), class_type ('theory'\|'lab'), is_service, is_physics_lab, default_weekly_sessions (1..14), theory_slot_mode ('default'\|'consecutive_pair'\|'single_slot'), is_active, notes, created_at, updated_at` |
| 39 | `section_policies` | `20261127120000` | `id, cohort_id, student_group_id, batch, section` (unique `(batch, section)`), `calendar_system ('trimester'\|'bi_semester'), weekend_override_days (text[], validated consecutive), student_count (> 0), is_active, created_at, updated_at` + *(20261219)* `required_off_days (text[], never also in avoid_days)` |
| 40 | `policy_snapshots` | `20261127120000` | `id, scheduling_scope_id, revision_id, label, version, is_active, schema_version (= 1), default_section_weekend, batch_max_off_day_spread (0..3), max_section_internal_gap (0..3), allow_sessional_across_break, physics_lab_course_codes (text[]), policy_payload (jsonb), policy_hash (64-hex SHA-256)` + partial active uniqueness per revision/scope/global |
| 41 | `solver_jobs` | `20261127180000` | `job_id (text PK), scheduling_scope_id, revision_id, revision_version, policy_snapshot_id, semester_label, state ('queued'\|'ingesting'\|'solving'\|'rendering'\|'done'\|'failed'), progress (0..1), outcome, raw_status, termination_reason, proven_infeasible, conflicts, stats, validation, report, rows, service_rows, source_contract, workbook_storage_path, error, created_by, created_at, updated_at` |
| 42 | `timetable_distribution_boards` | `20261205000000` | `id (uuid PK), source_name, source_hash, sheet_name, row_count, rows (jsonb), resolved_at, updated_by, created_at, updated_at` |

---

## 2. Hosted Environment Topology (`yxqyrjyzxitrgkhgauli` vs. `oqwvxplteqtlrhktsplj`)

| Dimension | Production (`yxqyrjyzxitrgkhgauli`) | Staging (`oqwvxplteqtlrhktsplj`) |
| :--- | :--- | :--- |
| **Governance Role** | Live client-facing production (`AppConstants.supabaseUrl` + Cloudflare Pages **Env B** `https://universe-admin-exi.pages.dev` + Render `ENGINE_AUTH_MODE=enforced`). Strictly protected against unauthorized agent mutations. | Owner-approved isolated staging project powering Cloudflare Pages **Env A** (`https://universe-bfi.pages.dev`). Local engine E2E tests against Staging run local `uvicorn`. |
| **Promotion Workflow** | Owner-executed via **Supabase Dashboard → SQL Editor** only after Staging verification passes. See `docs/deployment/PHASE_4A1_AND_5B_SQL_PROMOTION_RUNBOOK.md`. | First target for all new migrations (`supabase/migrations/*`), verification scripts (`supabase/tests/*_verification.sql`), and seed scripts (`supabase/seed/*`). |
| **Push Webhook (`send_push_on_notification`)** | **INSTALLED & ENABLED** on `public.notifications` → `send-push` Edge Function. | **INTENTIONALLY ABSENT** (`0` triggers on `notifications`; `supabase_functions` schema absent; zero risk of outbound FCM pushes). |
| **`supabase_realtime` Publication** | **`public.cancellations` ONLY** | **`public.cancellations` ONLY** |
| **Storage Bucket Parity (`20261127220000`)** | 4 buckets (`timetables` 15 MiB, `resources` 50 MiB, `avatars` 5 MiB, `assignments` 25 MiB) with explicit MIME allowlists & Phase 5B write policies. | Aligned via `20261127220000_supabase_security_and_parity_hardening.sql` to identical size & MIME limits. |
| **Edge Functions** | `invite-admin` (`ACTIVE`, `verify_jwt: true`), `send-push` (`ACTIVE`, `verify_jwt: false`, `PUSH_WEBHOOK_SECRET` gated). | Test harness slugs only (`invite-admin-auth-test`, `send-push-auth-test`, `send-push-audience-test`). |

---

## 3. Stored Functions, RPCs & Triggers Inventory (`18` `public.*` + `20` `academic_private.*`)

`[VERIFIED: Repo Source]` — **All 38 functions enforce `SET search_path = ''`**.

### 3.1 `public.*` Functions (18 Total)

| Function | Security | Execute Grants | Purpose & Key Failure Codes |
| :--- | :--- | :--- | :--- |
| `public.my_role() -> text` | `SECURITY DEFINER` | `authenticated` | Selects caller's `role` from `public.profiles WHERE id = auth.uid()`. |
| `public.is_admin() -> boolean` | `SECURITY DEFINER` | `authenticated` | `coalesce(public.my_role() = 'admin', false)`. |
| `public.guard_profile_role() -> trigger` | `SECURITY DEFINER` | Revoked from `public`/`anon` (`20261127220000`) | Trigger on `profiles`: blocks unauthorized `teacher`/`admin` escalation unless matched in `public.whitelists` (`SQLSTATE 42501`, `hint = 'not_whitelisted'`). |
| `public.register_device_token(p_token, p_platform)` | `SECURITY DEFINER` | `authenticated` | Removes stale token ownership from prior user and upserts `(token, auth.uid(), p_platform, now())`. |
| `public.calculate_is_late() -> trigger` | `SECURITY INVOKER` | Revoked from `public`/`anon` (`20261127220000`) | Trigger on `submissions`: computes `NEW.is_late = (NEW.submitted_at > assignments.deadline)`. |
| `public.match_documents(query_embedding, match_count)` | `SECURITY INVOKER` | `authenticated` (`20261127220000`) | Cosine similarity RAG search using `operator(public.<=>)` under `SET search_path = ''`. |
| `public.publish_routine(...)` *(12 params, `20261127180000`)* | `SECURITY DEFINER` | `authenticated` | Enforces admin or scoped `publish`, optimistic `expected_revision_version` (`40001`), optional fresh passing `validation_report` check; archives outgoing active rows into `routine_versions.snapshot_rows`, sets prior `routines.is_active = false` (**zero `DELETE`**), inserts new rows with `teacher_codes text[]`, activates new version. |
| `public.restore_routine_version(p_version_id, p_notes)` *(`20261127180000`)* | `SECURITY DEFINER` | `authenticated` | Atomic 1-click PostgreSQL rollback from `snapshot_rows` or archived `routines`, creating a new `'rollback'` version linked via `restored_from_version_id`. |
| `public.academic_catalog() -> jsonb` | `SECURITY INVOKER` | `authenticated` | Returns schema-v1 catalog JSONB under caller RLS. |
| `public.apply_academic_mapping(p_mapping_id)` | `SECURITY INVOKER` | `authenticated` | Admin-only transactional identity backfill linking legacy rows (`40001` on stale row). |
| `public.save_academic_alias` / `replace_academic_alias_members` / `review_academic_alias` | `SECURITY DEFINER` | `authenticated` | Scoped `manage_catalog` / `approve` management of joint-section aliases (`B+C`). |
| `public.append_course_distribution_correction(...)` *(8 params)* | `SECURITY DEFINER` | `authenticated` | Locks revision `FOR UPDATE`, verifies `edit_draft` & `expected_revision_version` (`40001`), inserts immutable correction, increments `revision_version`, stales downstream artifacts. |
| `public.read_course_distribution_revision(target_revision)` | `SECURITY DEFINER` | `authenticated` | Verifies `accepted` status & `read_catalog`; returns base64 source, SHA-256, and corrections. |
| `public.read_active_policy_snapshot(p_revision_id, p_scope_id)` *(`20261127120000`)* | `SECURITY DEFINER` | `authenticated` | Resolves active `policy_snapshots` using `revision -> scope -> global` precedence. |
| `public.save_policy_snapshot(...)` *(`20261127120000`)* | `SECURITY DEFINER` | `authenticated` | Hashes canonical policy payload via SHA-256, increments version, stales prior `validation_report` artifacts. |
| `public.save_validation_report_artifact(...)` *(`20261127120000`)* | `SECURITY DEFINER` | `authenticated` | Persists current `validation_report` artifact and marks prior reports stale. |

### 3.2 `academic_private.*` Functions (20 Total)

- **Helpers (8):** `label_key`, `can_access`, `can_directory`, `can_cohort`, `can_scope`, `calendar_visible`, `year_visible`, `is_valid_consecutive_weekend`.
- **Trigger Functions (12):** `validate_calendar_links`, `keep_identity`, `review_alias`, `invalidate_alias_review`, `require_alias_members`, `guard_legacy_refs`, `guard_mapping_batch`, `assert_distribution_source_immutable`, `assert_distribution_correction_immutable`, `guard_distribution_revision`, `invalidate_distribution_artifacts`, `touch_updated_at`.

---

## 4. Security & Access-Control Matrix (RLS, Grants & Storage)

`[VERIFIED: Repo Source]` (`20261122160000`, `20261127120000`, `20261127180000`, `20261127220000`, `supabase/tests/*_verification.sql`)

- **RLS Enabled:** `100%` (all `42` `public.*` tables).
- **`anon` Revocation (`20261122160000` + `20261127220000`):** All `anon` table grants revoked across baseline, catalog, distribution, Gate C, and Gate D tables; `device_tokens`, `notification_reads`, and `timetable_course_eligibility` policies tightened to `TO authenticated`.
- **Admin / Config / Solver Isolation:** `timetable_rooms`, `timetable_faculty`, `timetable_settings`, `timetable_runs`, `catalog_courses`, `section_policies`, `academic_mapping_*` restrict SELECT and DML to `public.is_admin()`. `policy_snapshots`, `solver_jobs`, and `course_distribution_*` restrict access to `public.is_admin()` or authorized scoped `department_memberships`. `profiles` SELECT is restricted to `(id = auth.uid()) OR public.is_admin()`.
- **Course Assignments access:** `20261205000000` let anyone read `public.timetable_distribution_boards` (`read_all ... using (true)`). `20261217000000` limits reading and writing to admins (`revoke all from anon`, `to authenticated` + `is_admin()`). It takes effect only once that migration is applied.
- **Storage Buckets (`storage.objects` + `storage.buckets`, `20261122160000` + `20261127220000`):**

| Bucket | Public Read | Size Limit | Allowed MIME Types | Write Policy (`storage.objects`) |
| :--- | :--- | :--- | :--- | :--- |
| `timetables` | Yes (`storage_public_read`) | `15 MiB` | `.xlsx`, `.xls`, `application/octet-stream` | `authenticated` AND `public.is_admin()` |
| `resources` | Yes | `50 MiB` | PDF, DOCX, PPTX, XLSX, ZIP, PNG, JPEG, TXT | `authenticated` AND `public.my_role() IN ('teacher','admin')` |
| `avatars` | Yes | `5 MiB` | PNG, JPEG, WEBP | `authenticated` AND (`(storage.foldername(name))[1] = auth.uid()::text` OR `is_admin()`) |
| `assignments` | Yes | `25 MiB` | PDF, DOCX, DOC, ZIP, PNG, JPEG, WEBP, TXT, PPTX, XLSX | `authenticated` AND (owner folder OR `my_role() IN ('teacher','admin')`) |

---

## 5. Supabase Auth & Edge Functions

### 5.1 GoTrue PKCE, Whitelist Provisioning & Admin Role Gate
- Both React Web (`apps/web/src/services/supabase.ts`, `flowType: "pkce"`, `detectSessionInUrl: false`) and Flutter Mobile (`lib/main.dart`, `AuthFlowType.pkce`) enforce PKCE and reject unconfirmed email accounts (`email_confirmed_at == null`).
- Pre-provisioned roles live exclusively in `public.whitelists` (never `approved_users`). React Web's `AuthProvider.resolveAdminGate` auto-provisions whitelisted admin profiles (handling `23505`/`409` races) and routes non-admin `student`/`teacher` sessions to `/access-required`.

### 5.2 Edge Function 1: `invite-admin` (`supabase/functions/invite-admin/`)
- Validates caller JWT (`401`) and `profiles.role === 'admin'` (`403`), then validates `redirect_to` via `callback_policy.js` **before** any DB write or email send (`com.example.universe://reset-callback/` or exact match in `AUTH_WEB_CALLBACK_URLS`, ignoring `Origin`). Upserts `whitelists` (`role = 'admin'`) and calls `inviteUserByEmail`.
- Both React Web (`extractAndScrubInviteHash` + `adoptInviteSession`) and Flutter Mobile (`InvitationCallbackBridge`) scrub `#access_token=...&type=invite`, reject query strings, verify `/auth/v1/user` (`id`, `invited_at`, `email_confirmed_at`), exchange `refresh_token`, verify `expires_at > now + 60`, and enforce a 10-minute recovery window.

### 5.3 Edge Function 2: `send-push` (`supabase/functions/send-push/`)
- Triggered on `INSERT` into `public.notifications` by Production's `send_push_on_notification` DB webhook (absent on Staging).
- `webhook_auth.js` fails closed (`503` if `PUSH_WEBHOOK_SECRET` unset; `401` on constant-time XOR mismatch).
- `audience.js` filters `public.profiles` by `target_role`, `target_batch`, and **`target_section` split on `'+'`** (so joint sections like `"B+C"` fan out via `.in('section', ['B', 'C'])`), fetches tokens from `device_tokens`, dispatches FCM HTTP v1 via Web Crypto RS256 OAuth2 (`FCM_SERVICE_ACCOUNT`), and deletes stale `400`/`404` tokens.
