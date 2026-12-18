# CLAUDE.md — UniVerse Engineering Context

> Automatically loaded by **Claude Code**.
> **Codex** and **Antigravity** load [`AGENTS.md`](AGENTS.md), which enforces the exact same governance, architecture contracts, and skill routing.

**Authoritative References:**
- **Web Architecture & Delivery Roadmap:** [`docs/architecture/WEB_ARCHITECTURE_DESIGN_BLUEPRINT.md`](docs/architecture/WEB_ARCHITECTURE_DESIGN_BLUEPRINT.md) & [`docs/architecture/WEB_IMPLEMENTATION_ROADMAP.md`](docs/architecture/WEB_IMPLEMENTATION_ROADMAP.md)
- **Core Scheduling & Platform Master Plan:** [`docs/implementation/UniVerse_Implementation_Master_Plan_v1_1.md`](docs/implementation/UniVerse_Implementation_Master_Plan_v1_1.md)
- **Backend Architecture Pack (Zero-Secret Reference):** [`docs/backend/README.md`](docs/backend/README.md) (`01`–`05`)
- **Deployment & SQL Promotion Runbooks:** [`docs/deployment/CLOUDFLARE_PAGES_AND_CUTOVER_RUNBOOK.md`](docs/deployment/CLOUDFLARE_PAGES_AND_CUTOVER_RUNBOOK.md) & [`docs/deployment/PHASE_4A1_AND_5B_SQL_PROMOTION_RUNBOOK.md`](docs/deployment/PHASE_4A1_AND_5B_SQL_PROMOTION_RUNBOOK.md)

**Current Implemented Platform Baseline:**
- **Standalone React Web (`apps/web/`, Theme v3 `UniVerse Academic Ledger`):** Live on Cloudflare Pages **Environment B (Production):** `https://universe-admin-exi.pages.dev` → Production Supabase (`yxqyrjyzxitrgkhgauli`) and **Environment A (Staging):** `https://universe-bfi.pages.dev` → Staging Supabase (`oqwvxplteqtlrhktsplj`). Includes public `/` 5-act storyboard with verified 4-member team/advisor portraits, `/access-required` mobile guidance for non-admin sessions, `/admin/dashboard` (`Scheduling Health` 0–100 gauge, 5-lens Distribution Explorer, `ScheduleComparisonCard`), Track 1 `/admin/routine` (Generate / Upload / Manage / Archive v2b 1-click rollback), Committee Rules (`/admin/scheduling`, solver rules only), Course Assignments (`/admin/timetable/course-assignments`, the teacher is the only editable field of a row; one place to edit each thing: batches in Batches & Sections, courses in Courses, teachers in Faculty, who teaches in Course Assignments, slots and classes per week in Settings), `DaySlotMatrixPicker` with Quick Fill, teachers still to be appointed (`N1`, `N2`…) with an Appoint flow, Special courses (ACM) kept out of the solver, **Download current routine**, `600s` default (`60–1200s`) solver slider with scaled polling up to 25m ceiling + ~58s transient backoff, and live `progress_detail` telemetry.
- **Python FastAPI + OR-Tools CP-SAT Engine (`engine/`, `Engine v2.0.0`):** Hosted on Render (`https://universe-timetable-engine.onrender.com`) with `ENGINE_AUTH_MODE=enforced`, strict `ALLOWED_ORIGINS`, Render 512 MB memory tuning (`SOLVER_WORKERS=1`, `SOLVER_NUM_WORKERS=1`, `SOLVER_MAX_MEMORY_MB=320`, `SOLVER_LINEARIZATION_LEVEL=0`, `MAX_CONCURRENT_SOLVES=1`), startup orphan-job sweep (`mark_orphaned_jobs_on_startup`), 2027 `sb_secret_...`/`sb_publishable_...` key compatibility (`engine/auth.py`), OOXML/rate-limit guards (`engine/security_guards.py`), durable Postgres `public.solver_jobs` + Storage `timetables` persistence (`engine/job_store.py`), unified 5-pool rooms + CSE lab theory overflow + tri-semester room isolation, full `R1`–`R16`/`D1`–`D6`/`CD1` rules + Hybrid `R7`/`R6`/`R5` off-day resolution, hard min-2 / 2–5(6) section & 0–4(5) faculty daily load bounds, dynamic `friday_jummah_period` + Friday load minimization, 2-phase 100% daytime exhaustion & online minimization, non-timetabled project & red-row ingest exclusion, Phase 3B OOXML parser (`engine/parse_rendered.py`), and dynamic semester/break/day-off renderer (`engine/render.py`).
- **Supabase Database & Edge Functions (`supabase/`):** **42 `public.*` tables** across **30 migrations** (`001`–`016` excluding `010`, plus `20261022140809` through `20261219000000`; check that `20261217`, `20261218` and `20261219` have run before relying on them on a hosted project), **18 `public.*` + 20 `academic_private.*` functions** (all `SET search_path = ''`), RLS enabled on all tables, bucket-scoped Storage policies, archiving `publish_routine()` + `restore_routine_version()`, `routines.teacher_codes text[]`, and hardened `invite-admin` & `send-push` (with `B+C` split fan-out) Edge Functions. All hosted promotions are owner-executed via **Supabase Dashboard → SQL Editor** (Staging → `supabase/tests/*` verification → Production).
- **Flutter Mobile (`lib/`, `Obsidian Orbit` Dark):** Active Student & Teacher mobile app (Android & iOS compatibility preserved), 2027 `sb_publishable_...` key default, co-teacher `teacher_codes` & `B+C` parity, and `AdminWebNoticeScreen` for mobile admins. Legacy Flutter Web (`web/`) and `lib/features/admin/` are **pruned**.

## 1. Permanent Project Constraints (Non-Negotiable)

- **Implementation-First & Token Efficiency:** Do not repeat completed audits, re-plan settled phases, or re-run test suites that already have valid passing evidence. Load only the files required for your current task.
- **Preserve Architecture:** Keep the existing Flutter feature-first architecture (`ChangeNotifier` / `SafeChangeNotifier`) and `GoRouter` for Android and iOS mobile (`lib/`), while delivering all browser & admin experiences in the standalone React 19 + TypeScript + Vite application (`apps/web/`). Both clients share Supabase and the Python FastAPI OR-Tools CP-SAT backend without duplicating business logic.
- **User Controls UI/UX (Mandatory Approval Gate):** Before writing any major UI redesign, new workspace workflow, navigation overhaul, or theme change, present grounded design alternatives and trade-offs and wait for explicit user approval. Small defect fixes preserving an approved design may proceed directly.
- **Design System & Theme Governance:** Keep Flutter mobile (`lib/`) on UniVerse's dark Obsidian Orbit visual identity (`AppColors`, `AppTheme.dark`) with full Android and iOS compatibility. Standalone React Web (`apps/web/`) uses its own completely separate interchangeable Light + Dark (Light / Dark / System) design system (**UniVerse Academic Ledger** — strictly separate from Flutter's Obsidian Orbit `#0B0C0E` + `#FF7A00` and the retired cyan/3D Spatial Orbit prototype). Never introduce competing theme systems within either client or back-port mobile styling onto React Web.
- **Archive Exclusion Rule:** Do **NOT** scan or load files under `docs/archive/` unless explicitly instructed by the user.
- **Flutter Web Pruned Policy:** Legacy Flutter Web (`web/`) and Flutter desktop admin screens (`lib/features/admin/`) are **PRUNED**. Never implement web or admin features in Flutter and never run `flutter build web`; all web/admin work belongs exclusively in `apps/web/`. Signed-in admins on mobile route to `AdminWebNoticeScreen`. Flutter mobile Android & iOS Student/Teacher code remains active and protected.
- **iOS Scope (Compatibility vs. Feature Expansion):** Active net-new iOS-only feature expansion is deferred; **continuous iOS compatibility preservation is mandatory**. Never remove or break iOS deep links (`io.supabase.universe`, `com.example.universe`), URL schemes, auth callback compatibility, or shared Supabase contracts. *(Note: `lib/firebase_options.dart` currently targets Android only — guard any Firebase/push changes so iOS builds remain unblocked.)*
- **No Supabase CLI:** Never recommend, install, or use Supabase CLI during agent workflows. Use the connected Supabase integration/MCP when available; when database inspection or verification cannot be completed through it, give the user the exact read-only SQL query to run in **Supabase Dashboard → SQL Editor** and ask them to return its output. *(Only the automated CI `local-database` job runs disposable local Supabase checks via `tool/task1_local_checks.py`.)*
- **Supabase Environment Governance:** Production Supabase (`yxqyrjyzxitrgkhgauli`) is **live on Environment B** and strictly protected against any unauthorized agent mutations. Secondary Supabase project `oqwvxplteqtlrhktsplj` is the **owner-approved isolated staging project** (zero outbound `send_push_on_notification` webhook). Because shared Render (`universe-timetable-engine.onrender.com`) enforces **Production** Supabase JWTs (`ENGINE_AUTH_MODE=enforced`), local Staging end-to-end engine testing must run local `uvicorn` pointed at Staging Supabase. Any production database modification requires separate explicit owner authorization.
- **Hosted Services & Git Safety:** Never modify hosted Supabase, Firebase, OAuth, email/SMTP, or production configuration without explicit user approval. Never run `git reset`, `git clean`, `git stash`, or `git push`, and never discard uncommitted or untracked user work. Keep the user involved in manual dashboard actions.
- **PII & Workbook Safety:** Raw `engine/routine generation files/*.xlsx` and `workbook/*.xlsx` contain personal data and remain gitignored. Treat workbooks as read-only untrusted data; never execute macros, mutate original workbook bytes, or commit PII/secrets.

## 2. Selective Context-Loading Protocol

Do **not** read the entire master plan or all specialist references before every task:

- **Step 1 — Always-Loaded Global Rules:**
  - `CLAUDE.md` (auto-loaded by Claude Code) and [`AGENTS.md`](AGENTS.md) (auto-loaded by Codex & Antigravity).
- **Step 2 — Architecture & Relevant Master-Plan Section Only:**
  - Read [`docs/implementation/UniVerse_Implementation_Master_Plan_v1_1.md`](docs/implementation/UniVerse_Implementation_Master_Plan_v1_1.md) §1–§2 and **only the specific subsystem/phase section** relevant to the current task.
- **Step 3 — Task-Scoped Specialist & Subsystem Docs (When Relevant):**
  - Specialist skill [`SKILL.md`](.agents/skills/universe-implementation/SKILL.md) + **only the single matching role file** in `.agents/skills/universe-implementation/references/`.
  - Committee policy & workbook rules when touching scheduling/policy/distribution:
    - [`18-committee-decisions-and-policy-baseline-2026-11-04.md`](docs/timetable-audit-2026-10-20/18-committee-decisions-and-policy-baseline-2026-11-04.md) (decisions D1–D6, CD1 workbook columns `A`–`L`).
    - [`16-committee-traceability-2026-11-04.md`](docs/timetable-audit-2026-10-20/16-committee-traceability-2026-11-04.md) (detailed R1–R16 traceability matrix).
    - [`02-workbook-and-rules.md`](docs/timetable-audit-2026-10-20/02-workbook-and-rules.md) (workbook structure, formulas, anomalies).
  - Subsystem references when editing that subsystem: [`docs/backend/README.md`](docs/backend/README.md), [`engine/README.md`](engine/README.md), [`docs/backend-setup.md`](docs/backend-setup.md), [`PROJECT_STRUCTURE.md`](PROJECT_STRUCTURE.md), [`docs/architecture/WEB_ARCHITECTURE_DESIGN_BLUEPRINT.md`](docs/architecture/WEB_ARCHITECTURE_DESIGN_BLUEPRINT.md), and [`docs/deployment/CLOUDFLARE_PAGES_AND_CUTOVER_RUNBOOK.md`](docs/deployment/CLOUDFLARE_PAGES_AND_CUTOVER_RUNBOOK.md).
- **Step 4 — Task-Scoped Skills (Before Any Work):**
  - Seventeen active UniVerse skills live in `.agents/skills/`. Do **not** load all of them. Consult the **Skill-Routing Table** in §5, load only the matching row, and read each relevant skill's `SKILL.md` before writing code or proposing UI changes.
- **Step 5 — Historical / On-Demand Only:**
  - `docs/archive/**` and historical audit checkpoints `docs/timetable-audit-2026-10-20/01`–`15`. Do not load during routine implementation.

## 3. Architecture & Core Technical Contracts

- **React Web Layering (`apps/web/src/`):** Feature-first structure (`features/{admin,auth,onboarding,routine,scheduling}/`, `components/ui/`, `core/`, `services/`, `shared/`, `styles/`).
  - State & data: TanStack Query v5 (`@tanstack/react-query`) for server state, Zustand for local workspace/specimen stores, React Hook Form + Zod for forms, TanStack Table v9 + Virtual for dense ledgers.
  - Auth & callbacks: Supabase PKCE (`flowType: "pkce"`, `detectSessionInUrl: false`) + `extractAndScrubInviteHash()` / `adoptInviteSession()` (`src/services/supabase.ts`) across `/`, `/login`, `/forgot-password`, `/reset-password`, and `/access-required`.
  - Capability probing (`src/features/scheduling/services/schedulingCapabilities.ts`): 13 bounded `limit(1)` probes that detect optional tables and columns gracefully without calling OpenAPI roots or nil-UUID RPCs.
- **Flutter Mobile Layering (`lib/`):** `screen` → `ChangeNotifier` controller → feature service → Supabase.
  - Core modules: `lib/core/` (`constants`, `models`, `platform`, `router`, `services`, `theme`, `utils`), `lib/shared/`, `lib/features/` (`auth`, `dashboard`, `find_teacher`, `notifications`, `profile`, `resources`, `rooms`, `routine`, `teacher`).
  - Navigation: `AppRouter` (`GoRouter`) with `AuthController` redirect refresh (`AdminWebNoticeScreen` for mobile admins; `AppShell` / `RoleDesktopShell` for mobile/tablet students & teachers). Secondary routes use `context.push` + `RouteNames` (never `MaterialPageRoute` or hardcoded strings).
  - Auth callbacks: Native deep links use `com.example.universe://login-callback/` and `com.example.universe://reset-callback/` (`AuthCallbackPolicy`, `InvitationCallbackBridge`, `InvitationCallbackCoordinator`).
  - UI conventions: `package:universe/...` imports, `AppColors`, `AppTextStyles`, `AppSpacing`, `AppTheme.dark`, global Inter typography, `shared/utils/phosphor_compat.dart` icon shim, and `DropdownButtonFormField.initialValue`.
- **Course Distribution & Timetable Pipeline (`engine/`):**
  - **Immutable Source Contract:** `engine/distribution.py` (`SourceWorkbook`, `DistributionDraft`, `CellCorrection`, `CorrectionRevision`) and `supabase/migrations/20261106130000_course_distribution_contract.sql` (`course_distribution_*` tables + `append_course_distribution_correction` / `read_course_distribution_revision`). Original `.xlsx` bytes and SHA-256 hash are immutable; columns `J` and `L` retain formula + cached value; corrections require optimistic `expected_revision` (`40001`) and mark derived artifacts stale.
  - **Ingestion, Solver & Rendering:** `engine/ingest.py` (row-5 header binding, red-row & non-timetabled project exclusion, split/co-teacher collapsing, `B+C` preservation, credit precedence) → `engine/room_policy.py` & `engine/policy_constraints.py` (5-pool rooms, `R1`–`R16`/`D1`–`D6`, Hybrid `R7`, hard min-2 & daily load caps, dynamic Friday Jummah & Friday minimization) → `engine/solver.py` (adaptive 2-phase CP-SAT online minimization + greedy 5-pass room allocation + post-solve pull-in + `_validate`) → `engine/render.py` (dynamic semester/break/day-off Excel export).
  - **Clock & Publication:** Clock normalization uses `ClockTime` (`HH:MM:SS` in DB, `HH:MM` in engine). `publish_routine()` archives prior active rows non-destructively (`is_active = false` + `routine_versions.snapshot_rows`), persists `teacher_codes text[]`, and pairs with `restore_routine_version()` for 1-click PostgreSQL rollback (`20261127180000`).
- **Supabase Security & Schema (`supabase/`):**
  - Complete 30-migration chain: `001`–`016` (no `010`), `20261022140809` (academic catalog), `20261106130000` (course distribution contract), `20261122160000` (Phase 5B RLS & Storage hardening), `20261127120000` (Stage 5A Gate C catalogs & policy), `20261127180000` (Stage 5C Gate D `solver_jobs`, `teacher_codes[]`, archiving `publish_routine`, `restore_routine_version`), `20261127220000` (security & bucket parity hardening), `20261201000000` (course eligibility section rules, since retired), `20261202000000` (dynamic `friday_jummah_period`), `20261205000000` (`timetable_distribution_boards`), `20261206000000` (`schedule_external_cohorts`), `20261212000000` (`allow_theory_in_cse_labs`), and `20261215000000` (committee config enhancements: `avoided_slots`, `preferred_slots_mode`, `pending_availability_mode`, `contractual`, `booked_slots`, `unavailable_days`, `calendar_pool`, `low_credit_cse_theory_consecutive`, `guest_pending_availability_mode`, `theory_slot_mode`), `20261217000000` (routine committee rules: Special courses, to-be-appointed teachers, classes per week, optional room size), `20261218000000` (drops `timetable_course_eligibility`; run only after the new website is deployed), and `20261219000000` (section required days off, batches kept out of a room, rooms a teacher asked for).
  - Every table or RPC change requires matching TS/Python/Dart contracts, least-privilege grants/RLS, `SET search_path = ''` on all functions, and rollback-safe negative authorization tests (`supabase/tests/`). Never weaken RLS to bypass permission errors.

## 4. Verification Commands (Run Targeted Checks Only)

React Web (`apps/web/`):
```powershell
npm --prefix apps/web run typecheck
npm --prefix apps/web test -- <target.test.ts>
npm --prefix apps/web run build
```

Python Timetable Engine (`engine/`):
```powershell
Set-Location engine
.\.venv\Scripts\python.exe -m pytest tests/<target_test.py> -q
.\.venv\Scripts\python.exe -m uvicorn main:app --reload --port 8000
```

Flutter Mobile (repository root — Android/iOS only; never `flutter build web`):
```powershell
flutter analyze
flutter test <test/target_test.dart>
```

Supabase Edge Functions (repository root):
```powershell
deno test supabase/functions/send-push/webhook_auth_test.js supabase/functions/send-push/audience_test.js
deno test supabase/functions/invite-admin/callback_policy_test.js supabase/functions/invite-admin/handler_test.js
```

*Note:* `engine/tools/seed_config.py` and `engine/tools/generate_spring_2027_seed.py` rewrite config/seed files from workbooks — never run them as inspection commands. For Supabase database checks, use the connected Supabase integration or provide exact read-only SQL for **Supabase Dashboard → SQL Editor**.

## 5. UI/UX & Engineering Skills (`.agents/skills/`)

Seventeen active UniVerse project skills live in `.agents/skills/` (the retired `flutter-web-responsive-ui` skill is archived under `docs/archive/agent_skills_history/`; any third-party vendored skills such as `design-taste-frontend` are optional external references outside this governance table). Read only the specific `SKILL.md` combination matching your task:

1. [`system-security-and-hardening`](.agents/skills/system-security-and-hardening/SKILL.md) — Zero-trust Auth/PKCE/invite-bridge, Edge Functions, Postgres `SET search_path = ''` + RLS, Storage bounds, 2027 `sb_` API keys, untrusted `.xlsx` safety, FastAPI `429`/CORS, CSP `_headers`, and CI secret hygiene.
2. [`backend-evolution-and-resilience`](.agents/skills/backend-evolution-and-resilience/SKILL.md) — Expand–contract SQL migrations, `supabase/reconciliation/` rollbacks, 4-layer serialization contracts, durable Postgres `solver_jobs`, direct Storage downloads, and pure `engine/` domain boundaries.
3. [`fullstack-verification-and-ci`](.agents/skills/fullstack-verification-and-ci/SKILL.md) — Targeted Vitest/Playwright/pytest/Deno/SQL/Flutter verification matrix, cross-stack fixture parity, and 5-job GitHub Actions CI checks.
4. [`react-web-academic-design-system`](.agents/skills/react-web-academic-design-system/SKILL.md) — React Web (`apps/web/`) Theme v3 OKLCH tokens (`X-Grade Carbon Obsidian` Dark + `Crisp Daylight` Light + `X-Azure`), typography, dense tables, Landscape A4 print, and anti-slop gate.
5. [`react-web-motion-and-craft`](.agents/skills/react-web-motion-and-craft/SKILL.md) — React Web (`apps/web/`) public specimen, `motion/react` physics, Course Distribution Studio & board persistence, progressive disclosure, and honest async/telemetry states.
6. [`react-admin-backend-contracts`](.agents/skills/react-admin-backend-contracts/SKILL.md) — React Web (`apps/web/`) PKCE + invite bridge, FastAPI JWT/CORS & scaled polling, Supabase persistence truth, and capability probes.
7. [`ui-backend-policy-correlation`](.agents/skills/ui-backend-policy-correlation/SKILL.md) — Strict 1:1 correlation between UI controls (`apps/web/` & `lib/`), backend contracts, and Routine Committee rules (`R1`–`R16`, `D1`–`D6`, `CD1`, 5-pool rooms, daily load bounds, dynamic Friday Jummah).
8. [`universe-implementation`](.agents/skills/universe-implementation/SKILL.md) — Multi-layer coordinator with 5 role references (`web-platform`, `admin-distribution-ui`, `scheduling-cp-sat`, `backend-data-integrity`, `testing-reliability`).
9. [`universe-ux-principles`](.agents/skills/universe-ux-principles/SKILL.md) — Product-level UX reasoning, journeys, hierarchy, and the 6 unglamorous states across Mobile and Web.
10. [`universe-visual-design-system`](.agents/skills/universe-visual-design-system/SKILL.md) — Flutter Mobile (`lib/`) dark Obsidian Orbit tokens (`AppColors`, `AppTheme.dark`) and shared `U*` widgets.
11. [`flutter-interaction-motion`](.agents/skills/flutter-interaction-motion/SKILL.md) — Flutter Mobile (`lib/`) `AppMotion` timing, tactile press feedback, and reduced-motion safeguards.
12. [`accessibility-performance`](.agents/skills/accessibility-performance/SKILL.md) — Flutter Mobile (`lib/`) WCAG AA contrast, `Semantics`, keyboard traversal, and rebuild minimization.
13. [`visual-ui-qa`](.agents/skills/visual-ui-qa/SKILL.md) — Dual-client evidence-based visual QA (Playwright/DevTools for `apps/web/`, widget/golden checks for `lib/`).
14. [`universe-web-landing-storytelling`](.agents/skills/universe-web-landing-storytelling/SKILL.md) — Public `/` 5-act storyboard, Architectural U-Bridge `LedgerMark`, personalized hero/bento/topology craft, and verified 4-member team/advisor portrait colophon (`TeamColophon` + `teamAttribution.ts`).
15. [`universe-web-dashboard-telemetry`](.agents/skills/universe-web-dashboard-telemetry/SKILL.md) — Dynamic `/admin/dashboard` telemetry: `Scheduling Health` (`0–100`) gauge + Room Coverage & Room-Slot Load meters, 5-lens Distribution Explorer (`By Day | Batch | Section | Room | Teacher`), `ScheduleComparisonCard`, and zero-fabrication guardrails.
16. [`universe-web-tactile-interactions`](.agents/skills/universe-web-tactile-interactions/SKILL.md) — Shared `motion/react` tokens, CSP-safe WAAPI View Transitions theme toggle, `AnimatedTabs` vs. `<NavLink>`, `StatefulButton`/`ActionSwapCascade`, `HoldToConfirmButton`, `RulerSlider` (`60–1200s`), `DaySlotMatrixPicker` with Quick Fill, compact active-solver `IntersectingRings` + live `progress_detail`, global `/` search, and 3-zone `/admin/profile`.
17. [`scheduling-rule-registry-governance`](.agents/skills/scheduling-rule-registry-governance/SKILL.md) — Canonical 7-domain extensible rule taxonomy (`CAL`/`SEC`/`FAC`/`CRS`/`RM`/`ING`/`GOV`), single-source-of-truth registry (`engine/rule_registry.py` ↔ `apps/web/src/core/rules/ruleRegistry.ts`), legacy `R1`–`R16`/`D1`–`D6`/`CD1` traceability, committee-first UI naming, and anti-drift rule lifecycle protocol.

### Skill-Routing Table (Sync in `AGENTS.md` §4 & `CLAUDE.md` §5)

| Work Type | Required Skills to Load (Load Only Matching Row) |
| :--- | :--- |
| **Adding, modifying, renaming, auditing, or surfacing ANY scheduling, validation, ingest, room, faculty, section, or governance rule** | `scheduling-rule-registry-governance` (Mandatory before introducing or editing rule IDs, rule copy, violation keys, or policy pillars) + `ui-backend-policy-correlation` |
| **Auth, RLS, Storage, Edge Functions, FastAPI JWT/CORS/rate-limits, `.xlsx` security, CSP, or CI secrets** | `system-security-and-hardening` (Mandatory before editing security boundaries) |
| **SQL migrations, RPCs, FastAPI endpoints (Phase 3B / Gate C–D / R1–R16), durable jobs, or cross-client contracts** | `backend-evolution-and-resilience` + `universe-implementation` (load single matching role reference) |
| **Any UI control, form, table, or admin view touching backend data or Committee Rules (`R1`–`R16`, `D1`–`D6`, `CD1`)** | `ui-backend-policy-correlation` + `universe-ux-principles` (+ `react-admin-backend-contracts` for `apps/web/`) |
| **React Web (`apps/web/`) design, layout, OKLCH tokens, typography, motion, or print** | `react-web-academic-design-system` + `react-web-motion-and-craft` |
| **React Web (`apps/web/`) Auth, Supabase queries/RPCs, FastAPI client, or capability gates** | `react-admin-backend-contracts` |
| **Flutter Mobile (`lib/`) UI, tokens, motion, or accessibility** | `universe-visual-design-system` + `flutter-interaction-motion` + `accessibility-performance` |
| **Full-stack testing, fixture parity, SQL negative RLS checks, or CI pipelines** | `fullstack-verification-and-ci` |
| **Visual/DOM screenshot & responsive QA (`apps/web/` or `lib/`)** | `visual-ui-qa` + active client design skill |
| **React Web public landing (`/`), 5-act storyboard, logo (`LedgerMark`), or team colophon** | `universe-web-landing-storytelling` + `react-web-academic-design-system` + `react-web-motion-and-craft` |
| **React Web `/admin/dashboard` telemetry, Recharts analytics, Scheduling Health gauge, or comparison charts** | `universe-web-dashboard-telemetry` + `react-web-academic-design-system` + `react-admin-backend-contracts` |
| **React Web tactile primitives (`AnimatedTabs`, `StatefulButton`, `RulerSlider`, `DaySlotMatrixPicker`, View-Transition theme toggle), sidebar, active-solver conduit, or `/admin/profile`** | `universe-web-tactile-interactions` + `react-web-academic-design-system` + `react-web-motion-and-craft` |

> **Context Efficiency Rule:** Do **not** load all skills for every task. Load only the specific row matching the active work type.

## 6. Reusable UI/UX Workflow & Design System Governance

For all UI/UX-related work, agents must follow this 11-step process:

1. **Identify Scope:** Identify the screen, component, or user workflow involved.
2. **Inspect Existing Baseline:** Inspect the existing implementation, theme, shared components, and relevant design decisions.
3. **Load Relevant Skills:** Load the relevant UI/UX skills per the routing table above.
4. **Understand Core Problem:** Understand the actual user problem before proposing a visual solution.
5. **Analyze Improvement Opportunities:** Identify opportunities to improve usability, hierarchy, consistency, responsiveness, and interaction quality.
6. **Formulate Alternatives:** For material redesigns, prepare a concise design proposal with relevant alternatives and trade-offs.
7. **Obtain User Approval:** Obtain explicit user approval before implementing material changes to screens, themes, navigation, or workflows (Mandatory Approval Gate).
8. **Architectural Implementation:** Implement within the existing architecture.
9. **Verification:** Run relevant tests and inspect actual rendered output.
10. **Visual & Responsive Testing:** Use screenshots and responsive browser testing where appropriate.
11. **Comprehensive Reporting:** Report changed files, verification evidence, and remaining issues.

*Routine fixes exception:* Small defect fixes that preserve an already-approved design can proceed without reopening the design approval process.

### Design System & Architecture Guardrails

All UI/UX work must respect the separated client architecture:

- **Mobile Client (`lib/` — Android & iOS compatibility):** Flutter frontend with Supabase backend, feature-first organization (`lib/features/`, `lib/core/`, `lib/shared/`), `ChangeNotifier` / `SafeChangeNotifier`, `GoRouter`, and dark Obsidian Orbit tokens (`AppColors`, `AppTheme.dark`, `AppSpacing`, `AppTextStyles`). Preserve Android and iOS compatibility continuously; never replace Flutter mobile with React/Next.js, scatter hardcoded styling, or bypass `lib/core/theme/`.
- **Web Client (`apps/web/` — Desktop Admin & Public Entry):** Standalone React 19 + TypeScript + Vite frontend governed by **UniVerse Academic Ledger** (`react-web-academic-design-system` + `react-web-motion-and-craft` + `react-admin-backend-contracts`). Students and teachers signing in on web receive the mobile-app guidance view (`/access-required`).
- **Mandatory UI/UX Approval Gate:** Obtain explicit user approval before implementing material screen, theme, navigation, or workflow changes.

### Approved Visual Directions

- **Flutter Mobile (`lib/` — Obsidian Orbit):** Dark-only Material 3 surface ramp (`#0B0C0E`..`#272B33`) with `#FF7A00` primary accent, `Inter` typography with tabular numerals, and full-bleed onboarding/auth experience. All permanent auth/backend, hosted-service, and Git guardrails remain enforced.
- **Standalone React Web (`apps/web/` — UniVerse Academic Ledger, Theme v3):** Combines **Precision Ledger** (administrative ergonomics), **Campus Atelier** (comfortable long-session usability), and **Archival Registrar** (institutional public presentation).
  - **Interchangeable Light + Dark (Light / Dark / System):** Full-parity Crisp Daylight Light (`C <= 0.004`) and X-Grade Carbon Obsidian Dark (`C <= 0.006`) + 10-step **X-Azure Blue** (`H = 246°–248°`, `--brand-50`..`--brand-950`) OKLCH tokens verified for WCAG AA contrast in `apps/web/src/styles/tokens.css`, with CSP-safe pre-paint `theme-init.js` and WAAPI View Transitions. Completely separate from Flutter's Obsidian Orbit (`#0B0C0E` + `#FF7A00`) and the retired dark-cyan Spatial Orbit prototype.
  - **Typography:** `Source Serif 4` (editorial headlines), `IBM Plex Sans` (UI and dense operational tables), `IBM Plex Mono` (course codes, time slots, and tabular numerals).
  - **Timetable & Craft:** Custom CSS Grid + React scheduling matrix (not a Gregorian calendar library) with dynamic midday break, Official Committee Day Sheet + Landscape A4 print, Course Assignments + Committee Rules, restrained `motion/react` + CSS transitions honoring `prefers-reduced-motion`, user-controlled illustrative public timetable, invisible UI in dense operational tables, and backend-derived dashboard telemetry.
