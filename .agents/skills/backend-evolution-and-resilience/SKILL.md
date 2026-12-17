---
name: backend-evolution-and-resilience
description: Safe database migrations, cross-platform contracts (Postgres, FastAPI, React Web, Flutter Android/iOS), stateless compute & durable async jobs, direct object storage, caching, and solver/RPC evolution. Mandatory before authoring SQL migrations, modifying RPCs, adding FastAPI endpoints, or changing shared data contracts. Do NOT use for CSS/UI styling.
---

# UniVerse Backend Evolution & System Resilience

Evolve UniVerse's shared backend (Supabase 42-table Postgres schema across 29 migrations, FastAPI + OR-Tools CP-SAT engine, Edge Functions, React Web Admin Console, and Flutter Android/iOS Mobile) safely without breaking live clients or losing routine data.

## 1. Expand–Contract Migrations & Environment Governance

1. **Zero Supabase CLI & Production Gate:**
   - Never install or run Supabase CLI during agent workflows. Apply SQL via **Supabase Dashboard → SQL Editor** (or inspect read-only via the connected Supabase integration).
   - Always test migrations and rollback scripts on **Staging (`oqwvxplteqtlrhktsplj`)** first. Never touch **Production (`yxqyrjyzxitrgkhgauli`)** without explicit owner authorization.
2. **Strictly Additive Expand–Contract Discipline:**
   - Add new columns with safe defaults (e.g., `teacher_codes text[] not null default '{}'`, `preferred_sections text[] not null default '{}'`, `friday_jummah_period integer`), new tables, or additive RPC parameters before updating clients. Never drop or rename columns still read by live Flutter Android/iOS builds (`routines`, `cancellations`, `notifications`, `notification_reads`, `resources`, `device_tokens`, `profiles`).
   - Pair every migration in `supabase/migrations/` with an idempotent rollback script in `supabase/reconciliation/` and a rollback-safe verification script in `supabase/tests/`.

## 2. Cross-Platform Serialization Invariants (4-Layer Contract)

Any change touching shared entities must preserve all four layers simultaneously (`Postgres ↔ FastAPI ↔ React Web ↔ Flutter Mobile`):

1. **Clock Normalization:** PostgreSQL `time` columns store `HH:MM:SS`; FastAPI engine config/rows exchange `HH:MM` (or `HH:MM:SS` normalized via `ClockTime`).
2. **Co-Teacher & Joint-Section Parity:** `public.routines.teacher_codes text[]` (GIN-indexed, `20261127180000`) coexists with scalar `teacher_code`. Keep `teacher_code` populated (primary/joined display) alongside `teacher_codes text[]` so all mobile/web builds remain compatible; `lib/core/models/routine_model.dart`, `FindTeacherController`/`TeacherLocationService`, `NotificationItem.matchesAudience`, and `supabase/functions/send-push/audience.js` all expand `teacher_codes` and split joint sections on `'+'` (`B+C` → `['B', 'C']`).
3. **Mobile Deep Links & Realtime:** Preserve `com.example.universe://login-callback/` and `com.example.universe://reset-callback/` in `ios/Runner/Info.plist`, `AndroidManifest.xml`, and `invite-admin/callback_policy.js`. Remember `supabase_realtime` publishes **only** `public.cancellations`; use TanStack Query invalidation + explicit Refresh elsewhere.
4. **Notification Enum Integrity:** `public.notifications.type` enforces the 6-value CHECK constraint `'university' | 'class_cancel' | 'room_change' | 'test_reminder' | 'assignment' | 'exam'` — never introduce unbacked enum strings.

## 3. Stateless Compute & Durable Async State

1. **Durable Solver Jobs (`engine/job_store.py` + `public.solver_jobs`):**
   - `engine/job_store.py` persists job lifecycle, live `progress_detail` telemetry, structured `D6` outcomes/conflicts, `soft_metrics`, and rendered `.xlsx` outputs (`timetables/solver_jobs/{job_id}.xlsx`) in PostgreSQL + Supabase Storage, with bounded in-memory fallback (`_MEMORY_JOBS`, max 12) for offline/unit tests.
   - Keep `mark_orphaned_jobs_on_startup()` (lifespan daemon thread), heartbeat updates (`SOLVER_HEARTBEAT_INTERVAL_S = 15s`), and stale-job detection (`STALE_JOB_TIMEOUT_S = 45s`) intact so Render restarts/OOMs surface clean terminal errors rather than infinite hangs.
   - Keep status reads lightweight (`get_job_status` selects summary/status columns without multi-MB `rows`/`report` blobs) and drop workbook bytes from RAM immediately after Storage upload.
2. **Idempotency & Bounded Client Recovery:**
   - Mutating RPCs (`append_course_distribution_correction`, `publish_routine`) enforce optimistic version checks (`expected_revision_version`, `SQLSTATE 40001`) so stale revisions fail cleanly without discarding user drafts.
   - Client pollers (`apps/web/src/features/routine/services/timetableEngineService.ts`) scale max polls with `time_limit_s` (`DEFAULT_MAX_POLLS = 600`, up to ~25m ceiling for 1200s runs), back off `+4s` on `HTTP 429`, ride out ~58s of transient network/5xx blips, proactively refresh near-expiry JWTs, and reconnect across page reloads.

## 4. Direct Object Storage, Query Discipline & Recoverable Publication

1. **Never Proxy Binaries Through Render:**
   - Stream `.xlsx` downloads and archive previews directly from Supabase Storage (`timetables` bucket) in the browser rather than routing file bytes through FastAPI on Render.
2. **Bounded Reads & Query Efficiency:**
   - Never issue unbounded `SELECT *` on growing history tables (`routine_versions`, `timetable_runs`, `notifications`, `routines` archives, `solver_jobs`). Select explicit columns, apply `.order(..., { ascending: false }).limit(...)`, and tune TanStack Query `staleTime` + targeted mutation invalidation.
3. **Non-Destructive Archiving Publication & Rollback (`20261127180000`):**
   - `public.publish_routine(...)` (12-param `SECURITY DEFINER`) archives outgoing active rows into `routine_versions.snapshot_rows` and marks prior `routines.is_active = false` without destructive `DELETE`.
   - `public.restore_routine_version(p_version_id, p_notes)` performs atomic 1-click PostgreSQL rollback linked via `restored_from_version_id` (`source = 'rollback'`).

## 5. Clean Domain Boundaries in `engine/`

- Keep pure domain/policy models (`engine/domain.py`), deterministic workbook normalization (`engine/distribution.py`, `engine/ingest.py`), 5-pool room & course predicates (`engine/room_policy.py`), Gate C preflight validation (`engine/preflight.py`), CP-SAT rule/compliance builders (`engine/policy_constraints.py`), adaptive 2-phase solver & room allocator (`engine/solver.py`), and dynamic Excel rendering (`engine/render.py`) decoupled from FastAPI HTTP routing (`engine/main.py`).
- Express mandatory committee rules (`R1`–`R16`, `D1`–`D6`, 5-pool room separation, tri-semester `calendar_pool` isolation, dynamic `friday_jummah_period`, hard min-2 daily bounds when mathematically reachable, section 6-class & faculty 5-class hard daily caps, and `R4`/`R5`/`R7` blocks) as hard CP-SAT constraints, and optimization preferences (`R8`, `R9` break-side, `R12` lab pairing, CSE lab theory overflow spillover, Friday load minimization, and 100% daytime exhaustion / last-resort online slot minimization) as tiered weighted objectives — never silently drop hard constraints to fake feasibility.
- `POST /api/timetable/parse-rendered-workbook` (`engine/parse_rendered.py`) must remain strictly read-only/non-mutating OOXML XML parsing (never executing formulas/macros) with clock-aware validation and Jummah detection.
