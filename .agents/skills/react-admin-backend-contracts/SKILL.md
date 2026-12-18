---
name: react-admin-backend-contracts
description: Authoritative backend, Supabase Auth/RLS/RPC, FastAPI CP-SAT engine (JWT + CORS), public sandbox boundary, and persistence truth contracts for the UniVerse React Web application (apps/web/). Mandatory before writing any API client, auth flow, onboarding sandbox, or admin persistence code.
---

# UniVerse React Web — Backend, Auth & Persistence Contracts

## 1. Platform Separation & Public Sandbox Boundaries
- **Authenticated Web Target:** **Administrators ONLY** in `apps/web/` (React 19 + TypeScript + Vite). Student and Teacher daily workflows live on **Flutter Mobile** (`lib/`, Android + continuous iOS compatibility). Legacy Flutter Web (`web/`, `lib/features/admin/`) is **pruned**; signed-in admins on mobile route to `AdminWebNoticeScreen`.
- **Shared Backend Safety:** Never alter shared Supabase schemas, RPC signatures, or FastAPI contracts in ways that break Android or iOS mobile clients (`com.example.universe://` deep links, auth callbacks, `routines`/`cancellations`/`notifications`/`resources` contracts).
- **Hosted Environment Governance (No Supabase CLI):**
  - **Repository Canonical Schema:** **42 `public.*` tables** across **30 migrations** (`001`–`016` excluding `010`, plus `20261022140809` through `20261219000000`). Services gracefully degrade optional post-baseline columns when probing unpromoted environments.
  - **Production (`yxqyrjyzxitrgkhgauli`):** Live on Cloudflare Pages **Environment B** (`https://universe-admin-exi.pages.dev`) with Render `ENGINE_AUTH_MODE=enforced`. Strictly protected against unauthorized agent mutations.
  - **Staging (`oqwvxplteqtlrhktsplj`):** Owner-approved isolated staging project (zero outbound `send_push_on_notification` webhook) powering Cloudflare Pages **Environment A** (`https://universe-bfi.pages.dev`). Run local `uvicorn` pointed at Staging Supabase when testing Staging end-to-end against FastAPI because shared Render enforces Production JWTs.
- **Public Entry Sandbox (`/`):** Unauthenticated routes (`/`, `/login`, `/forgot-password`, `/reset-password`, `/access-required`) must **never** call `/api/timetable/*` or query private tables. Interactive routine previews on `/` run 100% client-side on labeled illustrative fixtures (`routineFixtures.ts`). Keep dev preview mode gated strictly to `import.meta.env.DEV && !isSupabaseConfigured` (and `VITE_ENABLE_SCHEDULING_PREVIEW_ROUTE=false` in production).

---

## 2. Admin-Only Authentication, Whitelist & Invite Bridge (`src/services/supabase.ts`)
UniVerse uses **Supabase GoTrue (`flowType: 'pkce'`, `detectSessionInUrl: false`)**.

1. **Admin Role Gate (`AuthProvider.tsx`):**
   - Reject unconfirmed email-provider sessions (`email_confirmed_at == null`).
   - Hydrate `public.profiles` where `id = user.id`.
   - If missing, query `public.whitelists` where `lower(email) = lower(user.email)` AND `role = 'admin'`; if matched, insert own admin profile (guarded server-side by `guard_profile_role()` trigger; handle `23505`/`409` races and `SQLSTATE 42501` / `hint === 'not_whitelisted'`).
   - **Reject Non-Admins:** If `profile.role !== 'admin'`, block all `/admin/*` routes and render `/access-required` (Sign Out + Flutter Mobile guidance for Students/Teachers).
2. **`invite-admin` Implicit Hash Bridge (`extractAndScrubInviteHash` / `adoptInviteSession`):**
   - `POST <SUPABASE_URL>/functions/v1/invite-admin` returns implicit hash tokens (`#access_token=...&type=invite`).
   - Before router redirects settle, scrub the URL hash via `window.history.replaceState` (rejecting query strings), verify `/auth/v1/user` (`id`, `invited_at`, `email_confirmed_at`), exchange the refresh token, verify `expires_at > now + 60`, adopt the session, and route to `/reset-password` with a 10-minute `RECOVERY_TTL_MS` TTL.
   - Register exact web origins (no wildcards/query/hash) in Supabase Auth Redirect URLs and Edge Function `AUTH_WEB_CALLBACK_URLS`.

---

## 3. Python FastAPI CP-SAT Engine Contract (`engine/main.py` + `engine/auth.py`)
Base URL via `import.meta.env.VITE_TIMETABLE_BASE_URL` (`src/services/engineHealth.ts`; hosted default: `https://universe-timetable-engine.onrender.com`).

| Method & Path | Purpose | Exact Contract |
| :--- | :--- | :--- |
| `GET /` | Health check (**NOT `/health`**) | `200 { service: "universe-timetable-engine", version: "2.0.0", ok: true, auth_mode }`. Public (unauthenticated), `5s` timeout. |
| `POST /api/timetable/parse-rendered-workbook` | Phase 3B non-mutating `.xlsx` parser (`multipart/form-data`) | Fields: `file` (`.xlsx` ≤ 15 MiB, OOXML preflight guarded), optional JSON `config`, `subject_titles`, `validation_policy`. Returns `{ rows, service_rows, warnings, stats, validation, detected_format, sheet_names, detected_periods, detected_break, detected_semester, detected_jummah_period }`. |
| `POST /api/timetable/validate-policy-readiness` | Gate C non-mutating preflight validator (`application/json`) | Validates `policy_snapshot`, faculty, rooms, courses, sections, settings, and optional offerings. Returns `{ ok, policy_hash, allow_sessional_across_break, checks, blockers, warnings, summary, rule_coverage }`. |
| `POST /api/timetable/check-routine` | Final check for an edited routine | JSON `rows` + `config`. `checkRoutineRules()` compares the routine before and after an edit; only new problems are shown. Nothing is saved. |
| `POST /api/timetable/generate` | Submit async solve (`multipart/form-data`) | Fields: `file` (`.xlsx`, OOXML preflight + `ConcurrencyGuard`), optional `config` (JSON), `source_contract` (JSON), `time_limit_s` (FastAPI default `600.0`, clamped `1.0..1800.0`; React Web UI slider `60–1200s`, default `UI_DEFAULT_SOLVE_TIME_LIMIT_S = 600`), plus optional Gate D fields (`scheduling_scope_id`, `revision_id`, `revision_version`, `policy_snapshot_id`, `semester_label`, `semester`). Returns `200 { job_id }`. |
| `GET /api/timetable/jobs` | List durable solver jobs | Query: `revision_id`, `scheduling_scope_id`, `limit` (`1..100`, default `20`). Returns `{ jobs: [...] }` backed by `public.solver_jobs`. |
| `GET /api/timetable/status/{job_id}` | Poll lightweight job status | Poll every `2s`; `effectiveMaxPolls = max(600, ceil((timeLimitS + 300) * 1000 / 2000))` (~20–25 min ceiling). Returns `job_id`, `state`, `progress`, live `progress_detail` (`phase`, `label`, `online_floor`, `online_current`, `daytime_utilization_pct`), D6 outcome/conflicts, `workbook_storage_path`, and `stats`/`validation`/`soft_metrics` on completion. Backs off `+4s` on `429`; rides out ~58s of transient errors (`TRANSIENT_POLL_BACKOFF_MS`) with proactive JWT refresh and session job reconnect. |
| `GET /api/timetable/result/{job_id}` | Fetch full solved rows + report | Returns `rows`, `service_rows`, `stats`, `validation`, `soft_metrics`, `outcome`, `raw_status`, `termination_reason`, `proven_infeasible`, `conflicts`, `report`, `source_contract`, `has_workbook`, and Gate D scope/revision/policy IDs. |
| `GET /api/timetable/download/{job_id}` | Download rendered `.xlsx` | Binary `application/vnd.openxmlformats-officedocument.spreadsheetml.sheet` (sourced from Storage/cache). |

- **JWT, 2027 Keys, Rate-Limits & CORS (`engine/auth.py` + `engine/security_guards.py`):** All `/api/timetable/*` routes require `Authorization: Bearer <supabase_access_token>` + `profiles.role == 'admin'` (`ENGINE_AUTH_MODE=enforced` in Production), compatible with both legacy `eyJ...` and 2027 opaque `sb_secret_...` / `sb_publishable_...` keys. Only React Web (`apps/web/src/features/routine/services/timetableEngineService.ts`) calls `/api/timetable/*`.

---

## 4. Persistence Truth & Gate Boundaries (Zero Fabricated Persistence)
### A. Live Persisted Contracts (42-Table Repository Schema)
- **Routines, Archiving & Rollback:** `routines` (with `teacher_codes text[]`), `routine_versions` (with `snapshot_rows`, `storage_path`, `restored_from_version_id`, provenance IDs), `timetable_runs`, `solver_jobs`, RPCs `publish_routine(...)` (12-param non-destructive archiving) and `restore_routine_version(p_version_id, p_notes)`, Storage bucket `timetables`.
  - **Pre-Publish Guards (`validationGate.ts`):** Block publication on `blockingValidationErrorFor`, unconfirmed empty baseline tables, rehearsal profiles (`runWasPrivatePreview`), or co-teacher rows **only when `coTeacherStorageLive` is false** (lifted automatically once `routines.teacher_codes` is live).
- **Timetable Configuration & Catalog Tables (Exact Verified Columns):**
  - `timetable_settings` (`id = 1`): `semester_label, working_days, periods, weeks_in_term, blocked_periods, online_periods, allow_online_periods, excluded_periods, semester_map, fixed_sessions_per_week, friday_no_p4, service_scope, weights` + additive `friday_jummah_period` (`20261202`), `schedule_external_cohorts` (`20261206`), `allow_theory_in_cse_labs` (`20261212`), `low_credit_cse_theory_consecutive` & `guest_pending_availability_mode` (`20261215`). Services degrade cleanly if an older hosted target omits newer optional columns.
  - `timetable_rooms`: baseline (`id, name, building, is_lab, is_gallery, capacity, is_active, dept, campus, features`) + extended (`room_pool_role` 5-pool: `general | cse_lab | ecl_lab | physics_lab | gallery | other`, `available_slots`, `booked_slots`, `unavailable_days`, `calendar_pool`: `all | bi_semester | tri_semester`).
  - `timetable_faculty`: baseline (`id, acronym, full_name, dept, designation, off_days, is_active, courses, home_department_id`) + extended (`employment_type`: `permanent | adjunct | contractual | guest`, `allow_three_off_days`, `is_sust_adjunct`, `external_blocked_slots`, `available_slots`, `preferred_slots`, `avoided_slots`, `preferred_slots_mode`: `soft | strict`, `pending_availability_mode`: `inherit | strict_whitelist | open_until_declared`).
  - `timetable_distribution_boards`: one row whose `rows` hold Course Assignments, the only record of who teaches which course in which section (`CRS-05`). The eligibility table is dropped by `20261218000000`.
  - `timetable_distribution_boards` (`20261205`): persistent Course Distribution Board JSONB snapshots (`source_name, source_hash, sheet_name, row_count, rows, resolved_at, updated_by`; falls back to `localStorage` only if table absent).
  - `catalog_courses` (`20261127120000`, `20261215`): `code, title, department_id, dept_code, credit, class_type, is_service, is_physics_lab, default_weekly_sessions, theory_slot_mode ('default' | 'consecutive_pair' | 'single_slot'), is_active, notes`.
  - `section_policies` (`20261127120000`): `cohort_id, student_group_id, batch, section, calendar_system ('trimester' | 'bi_semester'), weekend_override_days, student_count, is_active`.
- **Operations & Realtime:** `profiles`, `whitelists`, `notifications` (`type` enum: `'university' | 'class_cancel' | 'room_change' | 'test_reminder' | 'assignment' | 'exam'`), `resources` + Storage buckets `resources` & `avatars`. `supabase_realtime` publishes ONLY `public.cancellations`; use TanStack Query invalidation + explicit Refresh elsewhere.

### B. Track 2 Capability Probing & Preflight Scanners
- **Live Capability Probe (`schedulingCapabilities.ts`):** Executes 13 bounded `limit(1)` RLS-protected `SELECT` probes across Track 2 (`course_distribution_*`), Gate C (`policy_snapshots`, `course_distribution_artifacts.payload/summary/has_blockers`, `catalog_courses`, `section_policies`, extended faculty/room columns), and Gate D (`solver_jobs`, `routine_versions.snapshot_rows`, `routines.teacher_codes`) — **never** call `GET /rest/v1/` OpenAPI root (`401`) and **never** invoke RPCs with nil UUIDs (`P0002` `500`). Reports optional parts truthfully when present, and fails closed when absent on an unpromoted target.
- **RPC Contracts:** `read_course_distribution_revision`, 8-param `append_course_distribution_correction` (`SQLSTATE 40001` concurrency), `read_active_policy_snapshot`, `save_policy_snapshot`, `save_validation_report_artifact`, `publish_routine`, `restore_routine_version`.
- **Preflight Scanners & Override Modals (`/admin/routine?tab=generate`):**
  - `workbookFacultyScanner.ts` + `ImportMissingFacultyModal.tsx` scan `.xlsx` (including self-closing `<c .../>` cells, red-row & non-timetabled project exclusions) and In-App Distribution rows against `timetable_faculty` and surface `missing-faculty-preflight-banner` for 1-click reactivation/import.
  - `workbookCourseScanner.ts` + `CourseRoomPoolReviewModal.tsx` mirror `engine/ingest.py` + `engine/room_policy.py` 3-tier dynamic 5-pool classification (`theory`, `gallery`, `cse_lab`, `ecl_lab`, `physics_lab`) against `catalog_courses` (`notes` `[pool:...]` tag, `class_type`, `is_physics_lab`, `theory_slot_mode`).
