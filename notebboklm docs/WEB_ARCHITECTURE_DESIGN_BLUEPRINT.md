# UniVerse — Standalone React Web Architecture & Design Blueprint

> **Document Role:** Living architectural & design specification for the standalone UniVerse React Web client (`apps/web/`), paired with [`WEB_IMPLEMENTATION_ROADMAP.md`](WEB_IMPLEMENTATION_ROADMAP.md) and [`docs/backend/README.md`](../backend/README.md).
> **Platform Topology:** Standalone React Web (`apps/web/`, Theme v3 **UniVerse Academic Ledger**) is live on Cloudflare Pages **Environment B (Production):** `https://universe-admin-exi.pages.dev` → Production Supabase (`yxqyrjyzxitrgkhgauli`) and **Environment A (Staging):** `https://universe-bfi.pages.dev` → Staging Supabase (`oqwvxplteqtlrhktsplj`), backed by Render FastAPI (`https://universe-timetable-engine.onrender.com`, `Engine v2.0.0`, `ENGINE_AUTH_MODE=enforced`). Legacy Flutter Web (`web/`) and `lib/features/admin/` have been **pruned**; Flutter Mobile (`lib/`) serves Android & iOS Students and Teachers.

---

## 1. Executive Summary

UniVerse operates as a cleanly separated dual-client platform over one shared backend:
- **Standalone React Web (`apps/web/`):** React 19 + TypeScript + Vite desktop-first Administrator Operations Console (`/admin/*`), Public Institutional Entry (`/`), and Student/Teacher mobile-app guidance (`/access-required`) governed by **UniVerse Academic Ledger** (Theme v3: interchangeable **Crisp Daylight Light** + **X-Grade Carbon Obsidian Dark** + **X-Azure**).
- **Flutter Mobile (`lib/`):** Active Student and Teacher companion app for Android with continuous iOS compatibility preserved, governed by **Obsidian Orbit** (`#0B0C0E` + `#FF7A00`). Signed-in mobile admins route to `AdminWebNoticeScreen` (`https://universe-admin-exi.pages.dev`).
- **Shared Backend:** Supabase PostgreSQL (**42 `public.*` tables** across **27 migrations**, `18` `public.*` + `20` `academic_private.*` functions, RLS on all 42 tables, bucket-scoped Storage policies, hardened Deno Edge Functions `invite-admin` & `send-push`) and Python 3.12.7 FastAPI v2.0.0 + OR-Tools CP-SAT engine (`engine/`).

---

## 2. Current Architecture Baseline

- **`apps/web/`:** Feature-first React 19 + TypeScript + Vite 6 + Tailwind CSS v4 codebase (`features/{admin,auth,onboarding,routine,scheduling}/`, `components/ui/` 23 primitives, `core/`, `services/`, `shared/`, `styles/`), verified by **50 Vitest unit/contract/contrast suites** and **8 Playwright E2E specs**.
- **`engine/`:** 14 Python modules (`main.py`, `auth.py`, `security_guards.py`, `job_store.py`, `domain.py`, `distribution.py`, `ingest.py`, `room_policy.py`, `preflight.py`, `policy_constraints.py`, `solver.py`, `render.py`, `parse_rendered.py`, `legacy_mapping.py`) with **36 pytest files** in `engine/tests/`.
- **`lib/`:** 139 Dart files across 9 Student/Teacher features (`auth`, `dashboard`, `find_teacher`, `notifications`, `profile`, `resources`, `rooms`, `routine`, `teacher`) with **18 Flutter test files**. Legacy `web/` and `lib/features/admin/` are deleted/pruned.

---

## 3. Approved Flutter Mobile + React Web Separation

### 3.1 Platform Audience & Responsibility Split

| Role / Surface | Primary Client | Visual Identity | Notes |
|---|---|---|---|
| **Administrators & Routine Committee** | Standalone React Web (`apps/web/`) | UniVerse Academic Ledger (Theme v3: Light / Dark / System + X-Azure) | Sole browser & admin surface; dense ledgers, 2D matrices, Landscape A4 print, 5-stage Scheduling Workbench. |
| **Students & Teachers** | Flutter Mobile (`lib/`) | Obsidian Orbit (Dark `#0B0C0E` + `#FF7A00`) | Android + continuous iOS compatibility; signing in on web routes to `/access-required` mobile guidance. |
| **Public Visitors** | Standalone React Web (`/`) | UniVerse Academic Ledger (Theme v3) | Plain-language 5-act storyboard, illustrative client-side specimen, verified team/advisor colophon; zero unauthenticated DB/engine calls. |

### 3.2 Retirement & Pruning of Flutter Web Admin Surface
Legacy Flutter Web (`web/`) and desktop admin screens (`lib/features/admin/`, including Dart `RoutineWorkbookParser` and `TimetableEngineService`) were **pruned** post-cutover after Phase 3B (`engine/parse_rendered.py`) and Stage 5C parity completed. Signed-in mobile admins are redirected exclusively to `AdminWebNoticeScreen`.

---

## 4. Frontend / Backend Responsibility Boundaries

### 4.1 What Remains in Supabase (PostgreSQL + RLS + Edge Functions)
- **42 `public.*` Tables across 27 Migrations:** Operational core (18), canonical academic catalog & department RBAC (15), immutable Course Distribution ledger (4), Gate C catalogs & policy snapshots (`catalog_courses`, `section_policies`, `policy_snapshots` — 3), durable `solver_jobs` (1), and persistent `timetable_distribution_boards` (1), plus Dec 2026 extensions (`preferred_sections`, `friday_jummah_period`, `schedule_external_cohorts`, `allow_theory_in_cse_labs`, `avoided_slots`, `booked_slots`, `unavailable_days`, `calendar_pool`, `theory_slot_mode`, `low_credit_cse_theory_consecutive`, `guest_pending_availability_mode`).
- **Authoritative Publication & Rollback:** 12-param `SECURITY DEFINER` `public.publish_routine(...)` archives prior active rows non-destructively (`routine_versions.snapshot_rows` + `routines.is_active = false`, zero `DELETE`) and writes `routines.teacher_codes text[]`. `public.restore_routine_version(...)` executes 1-click PostgreSQL rollback.
- **Storage & Edge Functions:** Bucket-scoped `timetables` (15 MiB), `resources` (50 MiB), `avatars` (5 MiB), `assignments` (25 MiB); `invite-admin` (strict `AUTH_WEB_CALLBACK_URLS`) and `send-push` (`PUSH_WEBHOOK_SECRET` + `B+C` split fan-out, Production webhook only).

### 4.2 What Remains in Python FastAPI (`engine/`)
- **8 HTTP Endpoints:** `GET /` (public health), `POST /api/timetable/parse-rendered-workbook` (Phase 3B OOXML parser), `POST /api/timetable/validate-policy-readiness` (Gate C preflight), `POST /api/timetable/generate` (async solve, `time_limit_s` default `600s` max `1800s`), `GET /api/timetable/jobs` (durable job history), `GET /api/timetable/status/{job_id}` (lightweight status + live `progress_detail`), `GET /api/timetable/result/{job_id}`, and `GET /api/timetable/download/{job_id}`.
- **Hardened Execution:** `ENGINE_AUTH_MODE=enforced` + strict `ALLOWED_ORIGINS` + 2027 `sb_` key support (`auth.py`), OOXML ZIP-bomb/macro preflight + `429` rate/concurrency limits (`security_guards.py`), Render 512 MB tuning (`SOLVER_WORKERS=1`, `SOLVER_MAX_MEMORY_MB=320`, `SOLVER_LINEARIZATION_LEVEL=0`, `MAX_CONCURRENT_SOLVES=1`), durable `public.solver_jobs` + Storage persistence + startup orphan sweep (`job_store.py`), and full `R1`–`R16`/`D1`–`D6`/`CD1` CP-SAT modeling.

### 4.3 What Lives in React Web (`apps/web/`)
- Admin authentication (`AuthProvider.tsx`: PKCE + `invite-admin` hash bridge + whitelist auto-provisioning + non-admin `/access-required` gate).
- Preflight workbook scanners (`workbookFacultyScanner.ts` + `ImportMissingFacultyModal.tsx`, `workbookCourseScanner.ts` + `CourseRoomPoolReviewModal.tsx`), in-browser Course Distribution `.xlsx` builder (`distributionXlsxBuilder.ts`), persistent Distribution Board + section-scoped eligibility editor (`ManageCourseEligibilityPage.tsx`), `DaySlotMatrixPicker` with Quick Fill, resilient scaled solver polling (`60–1200s` slider, default `600s`, scaled up to ~25m ceiling with ~58s transient backoff + session reconnect), live `progress_detail` telemetry (`SolverExecutionConduit.tsx`), 2D timetable matrix & Landscape A4 Committee Day Sheet print, Archive v2b direct Storage downloads + 2D preview + 1-click rollback, and Track 2 5-stage Committee Workbench (`SchedulingWorkbenchPage.tsx`).

---

## 5. Approved Visual Design Direction — UniVerse Academic Ledger

### 5.1 Three Complementary Pillars
- **Precision Ledger:** Crisp tabular typography, aligned columns, hairline dividers, and zero visual noise inside dense operational tables.
- **Campus Atelier:** Comfortable long-session ergonomics across full-parity Crisp Daylight Light and X-Grade Carbon Obsidian Dark modes.
- **Archival Registrar:** Institutional public entry (`/`) with scholarly `Source Serif 4` display type, `LedgerMark` (Architectural U-Bridge), interactive illustrative specimen, and borderless monochrome ink team/advisor portraits.

### 5.2 Explicit Theme & Visual Prohibitions
- Never inherit Flutter Mobile's Obsidian Orbit (`#0B0C0E` + `#FF7A00`) or the retired cyan/3D Spatial Orbit prototype.
- Never use `filter: blur(...)` animations, neon glows, generic filler badges, `SECTION 01` eyebrows, or 3D tilt inside `/admin/*`.

---

## 6. Typography, Color, Spacing & Accessibility Principles

### 6.1 Typography System (Anchor-First Pairing)
- **Editorial / Display (`/`, Auth):** `Source Serif 4` (`600`, `700`).
- **UI & Operational Tables (`/admin/*`):** `IBM Plex Sans` (`400`, `500`, `600`).
- **Codes, Clocks, Numerals & Hashes:** `IBM Plex Mono` (`400`, `500`, `tabular-nums`).

### 6.2 Color Architecture (OKLCH Dual-Theme Spine + Opaque sRGB Contrast Verification)
- Centralized in `apps/web/src/styles/tokens.css`: 4-layer near-achromatic **Crisp Daylight Light** (`C <= 0.004`) + **X-Grade Carbon Obsidian Dark** (`C <= 0.006`) + 10-step **X-Azure Blue** (`H = 246°–248°`, `--brand-50`..`--brand-950`, superseding the earlier Deep Botanical Pine draft), OKLCH chart scale (`--chart-1..4`), and 4 schedule semantics (`theory`, `lab`, `joint`, `conflict`).
- Automated opaque-sRGB WCAG AA contrast verification runs on every build via `apps/web/tests/unit/tokensContrast.test.ts`; supports `prefers-contrast: more` and `forced-colors: active`.

### 6.3 Spacing, Geometry, Craft & Density
- Strict `4px` grid, concentric radii (`12px` / `8px` / `6px`), `36px` compact admin bars, `40px` primary form controls, hover/`focus-within` invisible UI row actions, corner-triangle override provenance markers, and `react-resizable-panels` desktop split panes.

### 6.4 Accessibility & Restrained Motion
- Single `motion` (`motion/react`) stack wrapped in `<MotionConfig reducedMotion="user">`, CSP-safe WAAPI View Transitions theme switch (`ThemeProvider.tsx`), WAI-ARIA separation (`AnimatedTabs` `role="tablist"` for local panels vs. `<nav>` + `<NavLink aria-current="page">` for routes), `/` & `Ctrl+K` `CommandPalette`, and `HoldToConfirmButton` (800ms press-and-hold with keyboard confirmation).

---

## 7. Installed Technology Stack (`apps/web/package.json`)

| Layer | Installed Packages |
|---|---|
| Core & Routing | `react@^19.1.0`, `react-dom@^19.1.0`, `react-router-dom@^7.6.2`, `vite@^6.3.5`, `typescript@^5.8.3` |
| Styling & UI | `tailwindcss@^4.1.8`, `@tailwindcss/vite`, `@radix-ui/react-{dialog,dropdown-menu,switch,tooltip}`, `@phosphor-icons/react`, `cmdk`, `sonner`, `class-variance-authority`, `clsx`, `tailwind-merge`, `react-resizable-panels` |
| Data, Forms & Tables | `@supabase/supabase-js@^2.50.0`, `@tanstack/react-query@^5.80.7`, `@tanstack/react-table@^9.3.1`, `@tanstack/react-virtual@^3.14.26`, `zustand@^5.1.0`, `react-hook-form@^7.92.0`, `@hookform/resolvers`, `zod@^4.6.7` |
| Motion & Telemetry | `motion@^14.14.0` *(zero `framer-motion`)*, `recharts@^3.11.0`, `@number-flow/react@^0.6.2`, `canvas-confetti@^1.9.4` |
| Verification & Hosting | `vitest@^4.1.12`, `@testing-library/react`, `jsdom`, `@playwright/test@^1.65.1`; hosted on **Cloudflare Pages** (`_headers`, `_redirects`, `/theme-init.js`) |

---

## 8. Public Website UX Requirements (`/`)

5-act plain-language storyboard (`LandingPage.tsx`) with zero unauthenticated backend calls:
1. **Act I (`#overview`):** `RelationalNodeField` canvas, `ChromaticTextReveal` headline, `MetallicHeroButton` CTA, `ConvergenceCanvas` right schematic.
2. **Act II (`#preview`):** `AnnotatedText` heading + interactive client-side `AcademicLedgerPreview` (Section/Faculty/Room lenses, dynamic Friday Jummah & rule toggles, labeled illustrative preview).
3. **Act III (`#architecture`):** `EcosystemTopology` with `AnimatedBeam`.
4. **Act IV (`#workflow`):** `AcademicBentoGrid` (`BentoChecklist`, `BentoGauge`, `MagicCard`, `RollingNumber`) on verified factual capabilities only.
5. **Act V (`#team`) & Footer:** `TeamColophon` + `InkPortraitEntry` rendering 4 verified team & advisor entries with dedicated light & dark portraits (`apps/web/public/images/team/`), followed by `<MobileCompanionStrip />` for Students & Teachers.

---

## 9. Administrative Workspace UX Requirements (`/admin/*`)

- **Command Dashboard (`/admin/dashboard`):** `DashboardCommandHero`, verifiable warning strips (missing baseline, TBA rooms, R7 advisories), 5-lens `RoutineDistributionExplorer` (`By Day | Batch | Section | Room | Teacher`), `ConfiguredInputsPipeline`, `RoomCoverageRing` (`Scheduling Health 0–100` `BentoGauge` + Room Coverage & Room-Slot Load sub-metrics), `GovernanceLedgerCard`, and full-width `ScheduleComparisonCard`.
- **Configuration Pages (`/admin/timetable/*`):** Rooms (5-pool roles, `booked_slots`, `available_slots`, `unavailable_days`, `calendar_pool`), Faculty (`permanent|adjunct|contractual|guest`, `DaySlotMatrixPicker` Quick Fill for `external_blocked_slots`/`available_slots`/`preferred_slots`/`avoided_slots`), Course Eligibility & persistent Distribution Board (`timetable_distribution_boards`, `preferred_sections`, `section_constraint_mode`), Courses (`catalog_courses` + `theory_slot_mode`), Batches (`section_policies`), and Settings (dynamic `friday_jummah_period`, 6/7 slots decoupled from `Col L` Online, `schedule_external_cohorts`, `allow_theory_in_cse_labs`, `low_credit_cse_theory_consecutive`, `guest_pending_availability_mode`).
- **Operations & Governance (`/admin/users`, `/admin/broadcast`, `/admin/resources`, `/admin/profile`):** Whitelist + `invite-admin`, 6-enum campus broadcasts, Storage `resources` management, and 3-zone Admin Profile.

---

## 10. Custom Academic Timetable Design Concept

### Why Conventional Calendar Libraries Fail Academic Routine Requirements
Academic routines operate on a repeating 7-day institutional week (`Sun–Sat`) with variable period clocks, dynamic midday breaks, dynamic Friday Jummah locks, joint sections (`B+C`), co-teachers, and Landscape A4 committee day sheets — not Gregorian dates.

### Implemented CSS Grid Architecture
`AcademicTimetableMatrix.tsx` (Section / Faculty / Room lenses + Compact List toggle, dynamic midday break via `breakPolicy.ts`, Friday Jummah lock) paired with `CommitteeDaySheetView.tsx` (`@media print` `@page { size: A4 landscape; margin: 10mm; }`).

---

## 11. Capability-Driven UI Architecture

`schedulingCapabilities.ts` executes 13 bounded `limit(1)` RLS-protected probes (never calling `GET /rest/v1/` OpenAPI root or nil-UUID RPCs) to dynamically unlock **Gates A, B, C, and D** and extended catalogs (`catalog_courses`, `section_policies`, extended faculty/room columns, `routines.teacher_codes`) when present on the target Supabase project, failing closed cleanly when unpromoted.

### Mandatory Architectural Principles
- Never fabricate persistence or leak dev preview fixtures into Live Mode.
- Always surface honest unglamorous states (`LedgerTableSkeleton`, `LedgerEmptyState`, `LedgerFilterEmpty`, `LedgerErrorRecovery`, `StagedFeatureNotice`).

---

## 12. Track 1 (Operational Routine Console) vs. Track 2 (Committee Scheduling Workbench)

- **Track 1 (`/admin/routine`):** Direct operational workflow (`generate`, `upload`, `manage`, `archive` v2b 1-click rollback + `/admin/timetable/grid`) supporting uploaded `.xlsx` workbooks, in-browser Distribution Studio, preflight faculty/room-pool modals, resilient 20m-scaled polling, and guarded archiving publication.
- **Track 2 (`/admin/scheduling`):** 5-stage revision-governed workflow (`Distribution Ledger` → `Policy Studio` → `Preflight & Readiness` → `Revision Solve` → `Review, Diff & Publish`) with optimistic concurrency (`SQLSTATE 40001`), immutable source provenance, server-authoritative `validation_report` freshness checks, durable `solver_jobs` recovery, and diff-backed archiving publication.

---

## 13. Security and Cross-Platform Compatibility Principles

- **Zero-Trust Auth & CSP:** PKCE + `invite-admin` hash bridge; `apps/web/public/_headers` strict CSP (`script-src 'self'`, `frame-ancestors 'none'`).
- **FastAPI Hardening:** `ENGINE_AUTH_MODE=enforced`, strict `ALLOWED_ORIGINS`, OOXML upload preflight, `429` rate/concurrency limits, and 2027 `sb_` key support.
- **Database & Mobile Parity:** All 42 tables RLS-enabled; all 38 SQL functions `SET search_path = ''`; Production (`yxqyrjyzxitrgkhgauli`) strictly protected; Staging (`oqwvxplteqtlrhktsplj`) isolated with zero push webhook; Flutter Mobile (`lib/`) Android & iOS contracts preserved continuously.

---

## 14. Architectural Decision Status Matrix

| Decision Area | Current Implemented State | Authoritative Source |
|---|---|---|
| Theme & Accent System | Theme v3 **UniVerse Academic Ledger** (Full Light + Dark + System, **X-Azure Blue** `--brand-50..950`, superseding Deep Botanical Pine) | `apps/web/src/styles/tokens.css` |
| Web Hosting & Cutover | **Cloudflare Pages** Live: Env A (`universe-bfi.pages.dev`) + Env B (`universe-admin-exi.pages.dev`) | `docs/deployment/CLOUDFLARE_PAGES_AND_CUTOVER_RUNBOOK.md` |
| Rendered `.xlsx` Parsing | **Live (Phase 3B):** `POST /api/timetable/parse-rendered-workbook` (`engine/parse_rendered.py`) | `docs/backend/02_TIMETABLE_ENGINE_AND_SOLVER_ARCHITECTURE.md` |
| FastAPI Auth, CORS & Guards | **Live:** `ENGINE_AUTH_MODE=enforced`, `ALLOWED_ORIGINS`, `security_guards.py`, Render 512 MB tuning | `engine/auth.py`, `engine/security_guards.py`, `render.yaml` |
| Publication, Co-Teachers & Rollback | **Implemented (Stage 5C):** Archiving `publish_routine()`, `routines.teacher_codes text[]`, 1-click `restore_routine_version()`, durable `solver_jobs` | `supabase/migrations/20261127180000_*.sql` |
| Committee Rules & Matrix Config | **Implemented:** 42 tables / 27 migrations through `20261215000000`, 5-pool rooms, tri-semester isolation, daily bounds, dynamic Jummah, 2-phase online minimization | `docs/backend/01`–`05` |
| Legacy Flutter Web (`web/`, `lib/features/admin/`) | **Pruned** post-cutover; mobile admins route to `AdminWebNoticeScreen` | `lib/features/auth/screens/admin_web_notice_screen.dart` |
