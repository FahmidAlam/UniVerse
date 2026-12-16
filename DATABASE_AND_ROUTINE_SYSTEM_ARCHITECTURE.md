# UniVerse Database & Routine System Architecture (Executive Index)

> **Canonical Reference Pack:** This root document is a high-level architectural summary. For exhaustive table schemas, RLS matrices, Mermaid sequence diagrams, endpoint contracts, and client wiring, see the authoritative 5-file pack in [`docs/backend/README.md`](docs/backend/README.md):
> - [`01_SUPABASE_DATABASE_AND_SECURITY_ARCHITECTURE.md`](docs/backend/01_SUPABASE_DATABASE_AND_SECURITY_ARCHITECTURE.md)
> - [`02_TIMETABLE_ENGINE_AND_SOLVER_ARCHITECTURE.md`](docs/backend/02_TIMETABLE_ENGINE_AND_SOLVER_ARCHITECTURE.md)
> - [`03_FIREBASE_PUSH_AND_EXTERNAL_INTEGRATIONS.md`](docs/backend/03_FIREBASE_PUSH_AND_EXTERNAL_INTEGRATIONS.md)
> - [`04_END_TO_END_DATA_FLOWS_AND_INFRASTRUCTURE.md`](docs/backend/04_END_TO_END_DATA_FLOWS_AND_INFRASTRUCTURE.md)
> - [`05_FRONTEND_BACKEND_INTEGRATION_MATRIX.md`](docs/backend/05_FRONTEND_BACKEND_INTEGRATION_MATRIX.md)

---

## 1. Separated Client & Shared Backend Topology

```mermaid
graph TD
    subgraph Clients["Separated Clients"]
        RW["Standalone React Web (apps/web/)<br/>Admin Console + Public / (Cloudflare Pages)"]
        FM["Flutter Mobile (lib/)<br/>Student & Teacher App (Android + iOS compat)"]
    end

    subgraph Supabase["Supabase Platform (PostgreSQL + RLS + Edge Functions)"]
        Auth["GoTrue Auth (PKCE + invite-admin bridge)"]
        DB["PostgreSQL (42 public tables · 27 migrations · RLS)"]
        Storage["Storage (timetables · resources · avatars · assignments)"]
        RT["Realtime (public.cancellations only)"]
        EF["Edge Functions (invite-admin · send-push)"]
    end

    subgraph Engine["Timetable Engine (engine/ · Render Free 512MB)"]
        API["FastAPI v2.0.0 (JWT Auth + CORS + OOXML/429 Guards)"]
        CPSAT["OR-Tools CP-SAT (R1–R16 · 5-Pool Rooms · 2-Phase Online)"]
        Render["Dynamic Excel Renderer + Phase 3B OOXML Parser"]
        JS["Durable Job Store (public.solver_jobs + Storage)"]
    end

    FCM["Firebase Cloud Messaging (HTTP v1)"]

    RW -->|"PKCE Auth · RLS Queries · RPCs · Storage"| Supabase
    RW -->|"Bearer JWT · /api/timetable/*"| API
    FM -->|"PKCE/Google Auth · RLS Queries · Realtime"| Supabase
    API -->|"Admin JWT Verify + solver_jobs/Storage"| Supabase
    API --> CPSAT --> Render
    API --> JS
    EF -->|"send-push (B+C split)"| FCM --> FM
```

- **Standalone React Web (`apps/web/`):** Sole browser & administrator console (`UniVerse Academic Ledger`, Theme v3). Deployed to Production (`https://universe-admin-exi.pages.dev` → `yxqyrjyzxitrgkhgauli`) and Staging (`https://universe-bfi.pages.dev` → `oqwvxplteqtlrhktsplj`).
- **Flutter Mobile (`lib/`):** Student & Teacher companion (`Obsidian Orbit` dark). Legacy Flutter Web (`web/`) and `lib/features/admin/` are pruned; signed-in mobile admins route to `AdminWebNoticeScreen`.

---

## 2. Database Architecture Summary (`supabase/`)

The canonical repository schema comprises **42 `public.*` tables** across **27 SQL migrations** (`001`–`016` excluding `010`, plus `20261022140809` through `20261215000000`), **18 `public.*` functions**, **20 `academic_private.*` functions** (all `SET search_path = ''`), and RLS enabled on every table:

| Layer | Tables | Key Capabilities & Migrations |
|---|---|---|
| **Layer 1 — Operational Core & Timetable Config** | 18 | `profiles`, `whitelists`, `routines` (+ `teacher_codes text[]`), `routine_versions` (+ `snapshot_rows`, `storage_path`, `restored_from_version_id`), `cancellations` (Realtime), `notifications`, `notification_reads`, `device_tokens`, `resources`, `assignments`, `submissions`, `documents` (`pgvector`), `timetable_{rooms,faculty,courses,course_eligibility,settings,runs}`. |
| **Layer 2 — Canonical Academic Catalog & RBAC** | 15 | `departments`, `academic_calendars`, `academic_years`, `programs`, `academic_terms`, `cohorts`, `student_groups`, `cohort_terms`, `scheduling_scopes`, `department_memberships`, `group_aliases`, `group_alias_members`, `routine_group_links`, `academic_mapping_batches`, `academic_mapping_quarantine` (`20261022140809`). |
| **Layer 3 — Course Distribution Contract** | 4 | Immutable `.xlsx` ledger: `course_distribution_sources`, `course_distribution_revisions`, `course_distribution_corrections`, `course_distribution_artifacts` (`20261106130000`). |
| **Layer 4 — Gate C Catalogs & Policy** | 3 | `catalog_courses` (+ `theory_slot_mode`), `section_policies`, `policy_snapshots` + extended `timetable_faculty` & `timetable_rooms` columns (`20261127120000`, `20261215000000`). |
| **Layer 5 — Gate D Durable Jobs & Board Snapshots** | 2 | `solver_jobs` (`20261127180000`) and `timetable_distribution_boards` (`20261205000000`), plus section eligibility rules (`20261201000000`), dynamic `friday_jummah_period` (`20261202000000`), `schedule_external_cohorts` (`20261206000000`), and `allow_theory_in_cse_labs` (`20261212000000`). |

### Key Database Security & Publication Contracts
- **Non-Destructive Archiving Publication & Rollback (`20261127180000`):** `public.publish_routine(...)` (12-param `SECURITY DEFINER`) preserves outgoing active rows in `routine_versions.snapshot_rows`, marks prior rows `is_active = false` (no `DELETE`), and writes `routines.teacher_codes text[]`. `public.restore_routine_version(p_version_id, p_notes)` provides 1-click PostgreSQL rollback.
- **RLS & Storage Hardening (`20261122160000`, `20261127220000`):** Zero `anon` grants on baseline/catalog/config tables; bucket-scoped Storage write policies & MIME/size limits across `timetables` (15 MiB), `resources` (50 MiB), `avatars` (5 MiB), and `assignments` (25 MiB). *(Follow-up security hygiene item: tighten `timetable_distribution_boards` `read_all` policy from `using (true)` to admin-only `TO authenticated`.)*
- **Edge Functions:** `invite-admin` (admin JWT + strict `AUTH_WEB_CALLBACK_URLS` allowlist) and `send-push` (dedicated `PUSH_WEBHOOK_SECRET` + `B+C` joint-section split fan-out; Production webhook only, intentionally absent on Staging).

---

## 3. Routine Generation & Scheduling Engine Summary (`engine/`)

- **FastAPI Endpoints (8):** `GET /`, `POST /api/timetable/parse-rendered-workbook`, `POST /api/timetable/validate-policy-readiness`, `POST /api/timetable/generate`, `GET /api/timetable/jobs`, `GET /api/timetable/status/{job_id}`, `GET /api/timetable/result/{job_id}`, `GET /api/timetable/download/{job_id}`.
- **Committee Rule Parity (`R1`–`R16`, `D1`–`D6`, `CD1`):** Unified 5-pool rooms (`general`, `gallery`, `cse_lab`, `ecl_lab`, `physics_lab`) + CSE lab theory overflow + tri-semester room isolation (`calendar_pool`), Hybrid `R7` faculty off-day resolution, `R4`/`R5`/`R6`/`R8`/`R9` faculty windows & daily caps (`0–4` target, `5` hard cap), `R1`–`R3` section calendars & daily bounds (hard min-2 when reachable, `2–5` target, `6` hard cap), dynamic `friday_jummah_period` + Friday load minimization, adaptive 2-phase 100% daytime exhaustion & last-resort online minimization, `R12`/`R13` credit/block rules (incl. ML exception & D5 break-crossing gate), red-row & non-timetabled project ingest exclusion, and structured `D6` infeasibility diagnostics.
- **Cloud Resilience:** Render 512 MB tuning (`SOLVER_WORKERS=1`, `SOLVER_MAX_MEMORY_MB=320`, `SOLVER_LINEARIZATION_LEVEL=0`, `MAX_CONCURRENT_SOLVES=1`), startup orphan-job sweep, `600s` default (`1800s` max) solve budget, live `progress_detail` telemetry, and resilient React Web polling up to 25-minute ceiling with ~58s transient backoff.

---

## 4. Promotion & Verification Governance

- **No Supabase CLI locally:** All hosted SQL promotions are owner-executed in **Supabase Dashboard → SQL Editor** (Staging `oqwvxplteqtlrhktsplj` → rollback-safe verification scripts in `supabase/tests/` → Production `yxqyrjyzxitrgkhgauli`). See [`docs/deployment/PHASE_4A1_AND_5B_SQL_PROMOTION_RUNBOOK.md`](docs/deployment/PHASE_4A1_AND_5B_SQL_PROMOTION_RUNBOOK.md).
- **Automated CI (`.github/workflows/validate.yml`):** 5 jobs (`academic-domain`, `tools-and-functions`, `local-database`, `web-validate`, `flutter-validate`) plus `.github/workflows/supabase_keep_alive.yml` (2027 `sb_publishable_` compatible).
