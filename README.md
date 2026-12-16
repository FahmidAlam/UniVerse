<div align="center">
<img src="assets/icon/app_icon.png" width="96" alt="UniVerse app icon" />

# UniVerse — A Campus Companion

An institutional academic operations & campus companion platform combining a **Standalone React Web Admin Console (`apps/web/`)**, a **Flutter Mobile App (`lib/`)** for Students and Teachers, a **Python FastAPI + OR-Tools CP-SAT Timetable Engine (`engine/`)**, and a **Supabase PostgreSQL / RLS / Edge Functions Backend (`supabase/`)**.
</div>

**Authoritative References:**
- **Engineering Entrypoints:** [`AGENTS.md`](AGENTS.md) (Codex / Antigravity) & [`CLAUDE.md`](CLAUDE.md) (Claude Code)
- **Architecture & Roadmaps:** [`docs/architecture/WEB_ARCHITECTURE_DESIGN_BLUEPRINT.md`](docs/architecture/WEB_ARCHITECTURE_DESIGN_BLUEPRINT.md), [`docs/architecture/WEB_IMPLEMENTATION_ROADMAP.md`](docs/architecture/WEB_IMPLEMENTATION_ROADMAP.md), & [`docs/implementation/UniVerse_Implementation_Master_Plan_v1_1.md`](docs/implementation/UniVerse_Implementation_Master_Plan_v1_1.md)
- **Backend Architecture Pack:** [`docs/backend/README.md`](docs/backend/README.md) (`01`–`05`)
- **Repository Index:** [`PROJECT_STRUCTURE.md`](PROJECT_STRUCTURE.md)

## Platform Architecture & Separated Clients

- **Standalone React Web (`apps/web/`, Theme v3 `UniVerse Academic Ledger` — `X-Grade Carbon Obsidian` Dark / `Crisp Daylight` Light / `X-Azure`):**
  - Administrator Operations Console (`/admin/*`), Public Institutional Entry (`/`) with interactive illustrative timetable preview and verified team/advisor colophon, and Student/Teacher mobile-app guidance (`/access-required`).
  - Hosted on Cloudflare Pages: **Production (Env B)** `https://universe-admin-exi.pages.dev` and **Staging (Env A)** `https://universe-bfi.pages.dev`.
- **Flutter Mobile (`lib/`, `Obsidian Orbit` Dark — Android & iOS Compatibility):**
  - Student and Teacher daily companion (dashboards, 7-day weekly routine matrix & agenda, co-teacher `teacher_codes` & joint-section `B+C` matching, date-scoped class cancellations, real-time room & faculty lookup, course resources, FCM push notifications, and `TeacherR8PreferenceService`).
  - Signed-in admins on mobile route to `AdminWebNoticeScreen`. Legacy Flutter Web (`web/`) and `lib/features/admin/` have been pruned; continuous iOS compatibility (deep links, URL schemes, shared Supabase contracts) is preserved.
- **Python Timetable Engine (`engine/`, `Engine v2.0.0`):**
  - FastAPI + Google OR-Tools CP-SAT + `openpyxl`, hosted on Render (`https://universe-timetable-engine.onrender.com`) with enforced Supabase admin JWT auth (`ENGINE_AUTH_MODE=enforced`), strict `ALLOWED_ORIGINS`, OOXML upload security & `429` rate/concurrency guards, Render 512 MB memory tuning, startup orphan-job recovery, durable `public.solver_jobs` + Storage persistence, full `R1`–`R16`/`D1`–`D6`/`CD1` policy enforcement, unified 5-pool rooms + CSE lab theory overflow + tri-semester isolation, adaptive 2-phase online minimization, Phase 3B OOXML rendered parser, and dynamic Excel routine rendering.
- **Supabase Backend (`supabase/`):**
  - **42 `public.*` tables** across **27 migrations** (`001`–`016` excluding `010`, plus `20261022140809` through `20261215000000`), **18 `public.*` + 20 `academic_private.*` functions** (all `SET search_path = ''`), RLS across all 42 tables, bucket-scoped Storage policies (`timetables`, `resources`, `avatars`, `assignments`), non-destructive archiving `publish_routine()` + 1-click `restore_routine_version()`, and hardened Deno Edge Functions (`invite-admin`, `send-push` with `B+C` joint-section fan-out).

## Timetable Engine Pipeline

```text
Course Distribution .xlsx (immutable SHA-256 source / board snapshot) + Supabase policy & catalogs
  → security_guards.py: zero-trust OOXML upload preflight, rate-limiting & concurrency guard
  → distribution.py / ingest.py: formula/cached checks, red-row & project exclusion, co-teachers & B+C grouping
  → preflight.py / room_policy.py / policy_constraints.py: Gate C checks, 5-pool rooms, R1–R16 & D1–D6 constraints
  → solver.py: adaptive 2-phase CP-SAT online minimization + 5-pass room allocation + pull-in + validation
  → render.py: dynamic semester/break/day-off Excel export (CSE template)
  → job_store.py: durable Postgres solver_jobs + Storage timetables persistence & live progress_detail
  → React Web (apps/web/): 2D matrix review, diff, Landscape A4 Committee Day Sheet print, archiving publish & rollback
```

See [`engine/README.md`](engine/README.md) for full engine endpoints, rules, and tuning details, and [`docs/timetable-audit-2026-10-20/18-committee-decisions-and-policy-baseline-2026-11-04.md`](docs/timetable-audit-2026-10-20/18-committee-decisions-and-policy-baseline-2026-11-04.md) + [`16-committee-traceability-2026-11-04.md`](docs/timetable-audit-2026-10-20/16-committee-traceability-2026-11-04.md) for the committee scheduling baseline.

## Tech Stack Overview

| Layer | Implementation |
|---|---|
| Web Admin Console | React 19, TypeScript 5.8, Vite 6, Tailwind CSS v4, TanStack Query v5 & Table v9, Zustand, `motion/react`, Recharts v3, Radix UI, Phosphor Icons |
| Mobile App | Flutter / Dart (`>=3.0.0 <4.0.0`), `ChangeNotifier` / `SafeChangeNotifier`, `GoRouter`, Obsidian Orbit (`AppTheme.dark`) |
| Backend & Auth | Supabase Auth (PKCE + `invite-admin` bridge), PostgreSQL + RLS (42 tables), Storage (4 buckets), Realtime (`cancellations`), Deno Edge Functions |
| Permissions | Role whitelist gate (`016` `guard_profile_role`) + scoped department RBAC (`academic_private.can_scope`) + FastAPI admin JWT verification |
| Push Messaging | Firebase Core / FCM HTTP v1 (`send-push` Edge Function with `PUSH_WEBHOOK_SECRET` + `B+C` split) & `flutter_local_notifications` |
| Scheduling Engine | Python 3.12.7, FastAPI 2.0, Google OR-Tools CP-SAT, `openpyxl`, `httpx` |
| CI / Testing | 5-job GitHub Actions (`.github/workflows/validate.yml`): `pytest` (36 files), Vitest (50 files) + Playwright (8 specs), Flutter (18 files), Deno tests, disposable local DB verifier |

## Local Setup & Verification

### 1. Standalone React Web (`apps/web/`)

```powershell
Copy-Item apps/web/.env.example apps/web/.env.local
npm --prefix apps/web ci
npm --prefix apps/web run dev        # http://localhost:5173
npm --prefix apps/web run typecheck
npm --prefix apps/web test
npm --prefix apps/web run build
npm --prefix apps/web run test:e2e
```

### 2. Python Timetable Engine (`engine/`)

```powershell
Set-Location engine
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements-dev.txt
.\.venv\Scripts\python.exe -m uvicorn main:app --reload --port 8000
.\.venv\Scripts\python.exe -m pytest tests -q
```

### 3. Flutter Mobile App (Android & iOS)

```powershell
flutter pub get
Copy-Item dart_defines.example.json dart_defines.json
flutter run --dart-define-from-file=dart_defines.json
flutter analyze
flutter test --exclude-tags visual_capture
flutter build apk --release --dart-define-from-file=dart_defines.json
```

Fill `dart_defines.json` with `SUPABASE_URL`, `SUPABASE_ANON_KEY` (2027 `sb_publishable_...` supported), `GOOGLE_WEB_CLIENT_ID`, and `TIMETABLE_BASE_URL` (never place privileged server keys in client defines). Native auth callbacks use `com.example.universe://login-callback/` and `com.example.universe://reset-callback/`. Never run `flutter build web` (`web/` is pruned).

### 4. Supabase Backend & Edge Functions

See [`docs/backend-setup.md`](docs/backend-setup.md) and [`docs/deployment/PHASE_4A1_AND_5B_SQL_PROMOTION_RUNBOOK.md`](docs/deployment/PHASE_4A1_AND_5B_SQL_PROMOTION_RUNBOOK.md). **Note:** Do not install or use Supabase CLI during agent workflows; run hosted SQL inspections and owner-approved promotions in **Supabase Dashboard → SQL Editor** (Staging `oqwvxplteqtlrhktsplj` first → `supabase/tests/*` verification → Production `yxqyrjyzxitrgkhgauli`).

```powershell
deno test supabase/functions/send-push/webhook_auth_test.js supabase/functions/send-push/audience_test.js
deno test supabase/functions/invite-admin/callback_policy_test.js supabase/functions/invite-admin/handler_test.js
```

> **Safety Note:** Raw workbooks in `engine/routine generation files/` and `workbook/` contain personal data and remain gitignored. `engine/tools/seed_config.py` and `engine/tools/generate_spring_2027_seed.py` regenerate seed/config files — never run them for read-only inspection.

## Team

Department of Computer Science & Engineering, Leading University, Sylhet:
- **Fahmid Alam** — Project Lead (Batch 62 G)
- **Swadheen Islam Robi** — Core Developer (Batch 62 G)
- **Shahriar Ratul** — Core Developer (Batch 62 G)
- **Md. Jamaner Rahaman** — Faculty Advisor (Assistant Professor, Dept. of CSE)
