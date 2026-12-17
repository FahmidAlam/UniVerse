# AGENTS.md — UniVerse Project Rules & Entrypoint

> Automatically discovered project rules for **Codex** and **Antigravity**.
> **Claude Code** loads [`CLAUDE.md`](CLAUDE.md), which enforces the exact same governance, architecture contracts, and skill routing.

## 1. Authoritative References & Current System Baseline

- **Web Architecture & Delivery Roadmap:** [`docs/architecture/WEB_ARCHITECTURE_DESIGN_BLUEPRINT.md`](docs/architecture/WEB_ARCHITECTURE_DESIGN_BLUEPRINT.md) & [`docs/architecture/WEB_IMPLEMENTATION_ROADMAP.md`](docs/architecture/WEB_IMPLEMENTATION_ROADMAP.md)
- **Core Scheduling & Platform Master Plan:** [`docs/implementation/UniVerse_Implementation_Master_Plan_v1_1.md`](docs/implementation/UniVerse_Implementation_Master_Plan_v1_1.md)
- **Backend Architecture Pack (Zero-Secret Reference):** [`docs/backend/README.md`](docs/backend/README.md) (`01`–`05`)
- **Deployment & SQL Promotion Runbooks:** [`docs/deployment/CLOUDFLARE_PAGES_AND_CUTOVER_RUNBOOK.md`](docs/deployment/CLOUDFLARE_PAGES_AND_CUTOVER_RUNBOOK.md) & [`docs/deployment/PHASE_4A1_AND_5B_SQL_PROMOTION_RUNBOOK.md`](docs/deployment/PHASE_4A1_AND_5B_SQL_PROMOTION_RUNBOOK.md)

### Current Implemented Platform Architecture

- **Standalone React Web (`apps/web/`, Theme v3 `UniVerse Academic Ledger` — `X-Grade Carbon Obsidian` Dark / `Crisp Daylight` Light / `X-Azure`):**
  - Deployed on Cloudflare Pages **Environment B (Production):** `https://universe-admin-exi.pages.dev` → Production Supabase (`yxqyrjyzxitrgkhgauli`) and **Environment A (Staging):** `https://universe-bfi.pages.dev` → Staging Supabase (`oqwvxplteqtlrhktsplj`).
  - Public `/` 5-act institutional storyboard with `LedgerMark` (Architectural U-Bridge), interactive illustrative specimen, and verified 4-member team/advisor colophon with light/dark portraits; mobile-app guidance view (`/access-required`) for student/teacher sessions; full Administrator Operations Console (`/admin/*`) covering Dashboard telemetry (`Scheduling Health` 0–100 gauge, 5-lens Distribution Explorer, `ScheduleComparisonCard`), Track 1 Routine Operations (`/admin/routine` Generate / Upload / Manage / Archive v2b 1-click rollback), Committee Rules (`/admin/scheduling`, solver rules only), Timetable Grid + Landscape A4 Committee Day Sheet, Course Assignments (`/admin/timetable/course-assignments`, the teacher is the only editable field of a row; one place to edit each thing: batches in Batches & Sections, courses in Courses, teachers in Faculty, who teaches in Course Assignments, slots and classes per week in Settings), interactive `DaySlotMatrixPicker` with Quick Fill across Rooms & Faculty, and an Appoint flow for teachers still to be appointed (`N1`, `N2`…).
  - Resilient engine integration (`timetableEngineService.ts`): `600s` default (`60–1200s` UI `RulerSlider`, engine cap `1800s`), scaled polling up to 25-minute ceiling with ~58s transient backoff, session job reconnect, and live `progress_detail` telemetry (`SolverExecutionConduit`).
- **Python FastAPI + OR-Tools CP-SAT Engine (`engine/`, `Engine v2.0.0`):**
  - Hosted on Render (`https://universe-timetable-engine.onrender.com`) with `ENGINE_AUTH_MODE=enforced`, strict `ALLOWED_ORIGINS`, Render 512 MB memory tuning (`SOLVER_WORKERS=1`, `SOLVER_NUM_WORKERS=1`, `SOLVER_MAX_MEMORY_MB=320`, `SOLVER_LINEARIZATION_LEVEL=0`, `MAX_CONCURRENT_SOLVES=1`), startup orphan-job sweep (`mark_orphaned_jobs_on_startup`), 2027 opaque Supabase `sb_secret_...` / `sb_publishable_...` key compatibility (`engine/auth.py`), OOXML upload preflight & `429` rate/concurrency guards (`engine/security_guards.py`), and durable Postgres `public.solver_jobs` + Storage `timetables` persistence (`engine/job_store.py`).
  - Full `R1`–`R16` / `D1`–`D6` / `CD1` enforcement (`engine/policy_constraints.py`, `engine/solver.py`, `engine/room_policy.py`, `engine/preflight.py`, `engine/ingest.py`): unified 5-pool room roles (`general`, `gallery`, `cse_lab`, `ecl_lab`, `physics_lab`), dynamic 3-tier course room-pool classification, CSE lab theory overflow (`allow_theory_in_cse_labs`), tri-semester room isolation (`calendar_pool`), Hybrid Faculty Off-Day Resolution (`R7`/`R6`/`R5`, including `contractual` & `guest` pending-availability modes), section daily load bounds (hard min-2 when reachable, 2–5 target, 6 hard cap) & faculty daily load bounds (0–4 target, 5 hard cap), dynamic `friday_jummah_period` + Friday load minimization, adaptive 2-phase 100% daytime exhaustion & last-resort online minimization with post-solve pull-in, non-timetabled project & red-row ingest exclusion, non-numeric/retake cohort toggle (`schedule_external_cohorts`), Phase 3B non-mutating OOXML rendered parser (`engine/parse_rendered.py`), and dynamic semester/break/day-off Excel rendering (`engine/render.py`).
- **Supabase Database & Edge Functions (`supabase/`):**
  - Canonical repository schema: **42 `public.*` tables** across **29 migrations** (`001`–`016` excluding `010`, plus `20261022140809` through `20261218000000`), **18 `public.*` functions** and **20 `academic_private.*` functions** (all `SET search_path = ''`), RLS enabled on all tables, 4 bucket-scoped Storage policies (`timetables`, `resources`, `avatars`, `assignments`), non-destructive archiving `publish_routine()` + 1-click `restore_routine_version()`, `routines.teacher_codes text[]`, and 2 hardened Deno Edge Functions (`invite-admin` with strict callback allowlist; `send-push` with dedicated `PUSH_WEBHOOK_SECRET` and joint-section `B+C` split fan-out).
  - *SQL Promotion & Rollback Hygiene:* Every hosted migration promotion is owner-executed in **Supabase Dashboard → SQL Editor** (Staging `oqwvxplteqtlrhktsplj` first → rollback-safe verification scripts in `supabase/tests/` → Production `yxqyrjyzxitrgkhgauli`). See [`docs/deployment/PHASE_4A1_AND_5B_SQL_PROMOTION_RUNBOOK.md`](docs/deployment/PHASE_4A1_AND_5B_SQL_PROMOTION_RUNBOOK.md).
- **Flutter Mobile Client (`lib/`, `Obsidian Orbit` Dark — Android & iOS Compatibility):**
  - Active Student and Teacher mobile app (`139` Dart files under `lib/`), 2027 `sb_publishable_...` Supabase key default, co-teacher `teacher_codes` & joint-section `B+C` parity, `TeacherR8PreferenceService`, and `AdminWebNoticeScreen` redirecting signed-in mobile admins to the React Web console. Legacy Flutter Web (`web/`) and Flutter desktop admin screens (`lib/features/admin/`) are **pruned**.

## 2. Permanent Project Constraints

- **Implementation-First & Token Efficiency:** Do not repeat completed audits, re-plan settled phases, or re-run test suites that already have valid passing evidence. Load only the files required for the active task.
- **Preserve Architecture:** Keep the existing Flutter feature-first architecture (`ChangeNotifier` / `SafeChangeNotifier`) and `GoRouter` for Android and iOS mobile (`lib/`), while delivering all browser & admin experiences in the standalone React 19 + TypeScript + Vite application (`apps/web/`). Both clients share Supabase and the Python FastAPI OR-Tools CP-SAT backend without duplicating business logic.
- **User Controls UI/UX (Mandatory Approval Gate):** Before implementing any major UI redesign, new workspace workflow, navigation overhaul, or theme change, present grounded design alternatives and trade-offs and wait for explicit user approval. Small defect fixes preserving an approved design may proceed directly.
- **Design System & Theme Governance:** Keep Flutter mobile (`lib/`) on UniVerse's dark Obsidian Orbit visual identity (`AppColors`, `AppTheme.dark`) with full Android and iOS compatibility. Standalone React Web (`apps/web/`) uses its own completely separate interchangeable Light + Dark (Light / Dark / System) design system (**UniVerse Academic Ledger** — strictly separate from Flutter's Obsidian Orbit `#0B0C0E` + `#FF7A00` and the retired cyan/3D Spatial Orbit prototype). Never introduce competing theme systems within either client or back-port mobile styling onto React Web.
- **Archive Exclusion Rule:** Do **NOT** scan or load files under `docs/archive/` unless explicitly instructed by the user.
- **Flutter Web Pruned Policy:** Legacy Flutter Web (`web/`) and Flutter desktop admin screens (`lib/features/admin/`) are **PRUNED**. Never implement web or admin features in Flutter and never run `flutter build web`; all web/admin work belongs exclusively in `apps/web/`. Signed-in admins opening the mobile app route to `AdminWebNoticeScreen`. Flutter mobile Android & iOS Student/Teacher code remains active and protected.
- **iOS Scope (Compatibility vs. Feature Expansion):** Active net-new iOS-only feature expansion is deferred; **continuous iOS compatibility preservation is mandatory**. Never remove or break iOS deep links (`io.supabase.universe`, `com.example.universe`), URL schemes, auth callback compatibility, or shared Supabase contracts. *(Note: `lib/firebase_options.dart` currently targets Android only — guard any Firebase/push changes so iOS builds remain unblocked.)*
- **No Supabase CLI:** Never recommend, install, or use Supabase CLI during agent workflows. Use the connected Supabase integration/MCP when available; when database inspection or verification cannot be completed through it, provide the exact read-only SQL query for the user to run in **Supabase Dashboard → SQL Editor** and ask them to return its output. *(Only the automated CI `local-database` job runs disposable local Supabase checks via `tool/task1_local_checks.py`.)*
- **Supabase Environment Governance:** Production Supabase (`yxqyrjyzxitrgkhgauli`) is **live on Environment B** and strictly protected against any unauthorized agent mutations. Secondary Supabase project `oqwvxplteqtlrhktsplj` is the **owner-approved isolated staging project** (zero outbound `send_push_on_notification` webhook). Because shared Render (`universe-timetable-engine.onrender.com`) enforces **Production** Supabase JWTs (`ENGINE_AUTH_MODE=enforced`), local Staging end-to-end engine testing must run local `uvicorn` (`engine/.venv/Scripts/python.exe -m uvicorn main:app --port 8000`) pointed at Staging Supabase. Any production database modification requires separate explicit owner authorization.
- **Hosted Services & Git Safety:** Never modify hosted Supabase, Firebase, OAuth, email/SMTP, or production configuration without explicit user approval. Preserve all existing work, untracked files, Git history, and working-tree changes — never run `git reset`, `git clean`, `git stash`, or `git push`.
- **PII & Workbook Safety:** Raw `engine/routine generation files/*.xlsx` and `workbook/*.xlsx` contain personal data and remain gitignored. Treat workbooks as read-only untrusted data; never execute macros, mutate original workbook bytes, or commit PII/secrets.

## 3. Selective Context-Loading Protocol

Do **not** read the entire master plan or all specialist references for every task:

1. **Always Loaded (Global Rules):** `AGENTS.md` (for Codex/Antigravity) or `CLAUDE.md` (for Claude Code).
2. **Identify Scope & Read Relevant Architecture/Plan Sections Only:** Check [`docs/implementation/UniVerse_Implementation_Master_Plan_v1_1.md`](docs/implementation/UniVerse_Implementation_Master_Plan_v1_1.md) §1–§2 and read **only the specific subsystem/phase section** relevant to your task.
3. **Load Only the Relevant Specialist Reference:** When coordinating or executing multi-layer work, open [`.agents/skills/universe-implementation/SKILL.md`](.agents/skills/universe-implementation/SKILL.md) and **only the single role file** in `.agents/skills/universe-implementation/references/` matching your task.
4. **Load Relevant Skills (Before Any Work):** Do **not** load all skills. Consult the **Skill-Routing Table** in §4, load only the matching row, and read each relevant skill's `SKILL.md` before writing code or proposing UI changes.
5. **Load Domain/Subsystem Docs Only When Needed:**
   - Committee decisions & workbook rules: [`18-committee-decisions-and-policy-baseline-2026-11-04.md`](docs/timetable-audit-2026-10-20/18-committee-decisions-and-policy-baseline-2026-11-04.md), [`16-committee-traceability-2026-11-04.md`](docs/timetable-audit-2026-10-20/16-committee-traceability-2026-11-04.md), [`02-workbook-and-rules.md`](docs/timetable-audit-2026-10-20/02-workbook-and-rules.md).
   - Subsystem references: [`docs/backend/README.md`](docs/backend/README.md), [`engine/README.md`](engine/README.md), [`docs/backend-setup.md`](docs/backend-setup.md), [`PROJECT_STRUCTURE.md`](PROJECT_STRUCTURE.md), [`CLAUDE.md`](CLAUDE.md) §3–§4.
6. **Historical On-Demand Only:** Never load `docs/archive/**` or historical snapshots (`docs/timetable-audit-2026-10-20/01`–`15`) during routine implementation.

## 4. UI/UX & Engineering Skills (`.agents/skills/`)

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

## 5. Reusable UI/UX Workflow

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

## 6. Design System & Architecture Preservation

All UI/UX work must strictly respect the separated client architecture:

- **Mobile Client (`lib/` — Android & iOS compatibility):** Flutter frontend with Supabase backend, feature-first organization (`lib/features/`, `lib/core/`, `lib/shared/`), `ChangeNotifier` / `SafeChangeNotifier`, `GoRouter`, and dark Obsidian Orbit tokens (`AppColors`, `AppTheme.dark`, `AppSpacing`, `AppTextStyles`). Preserve Android and iOS compatibility continuously; never replace Flutter mobile with React/Next.js, scatter hardcoded styling, or bypass `lib/core/theme/`.
- **Web Client (`apps/web/` — Desktop Admin & Public Entry):** Standalone React 19 + TypeScript + Vite frontend governed by **UniVerse Academic Ledger** (`react-web-academic-design-system` + `react-web-motion-and-craft` + `react-admin-backend-contracts`). Students and teachers signing in on web receive the mobile-app guidance view (`/access-required`).
- **Mandatory UI/UX Approval Gate:** Obtain explicit user approval before implementing material screen, theme, navigation, or workflow changes.

### Approved Visual Directions

- **Flutter Mobile (`lib/` — Obsidian Orbit):** Dark-only Material 3 surface ramp (`#0B0C0E`..`#272B33`) with `#FF7A00` primary accent, `Inter` typography with tabular numerals, and full-bleed onboarding/auth experience. All permanent auth/backend, hosted-service, and Git guardrails remain enforced.
- **Standalone React Web (`apps/web/` — UniVerse Academic Ledger, Theme v3):** Combines **Precision Ledger** (administrative ergonomics), **Campus Atelier** (comfortable long-session usability), and **Archival Registrar** (institutional public presentation).
  - **Interchangeable Light + Dark (Light / Dark / System):** Full-parity Crisp Daylight Light (`C <= 0.004`) and X-Grade Carbon Obsidian Dark (`C <= 0.006`) + 10-step **X-Azure Blue** (`H = 246°–248°`, `--brand-50`..`--brand-950`) OKLCH tokens verified for WCAG AA contrast in `apps/web/src/styles/tokens.css`, with CSP-safe pre-paint `theme-init.js` and WAAPI View Transitions. Completely separate from Flutter's Obsidian Orbit (`#0B0C0E` + `#FF7A00`) and the retired dark-cyan Spatial Orbit prototype.
  - **Typography:** `Source Serif 4` (editorial headlines), `IBM Plex Sans` (UI and dense operational tables), `IBM Plex Mono` (course codes, time slots, and tabular numerals).
  - **Timetable & Craft:** Custom CSS Grid + React scheduling matrix (not a Gregorian calendar library) with dynamic midday break, Official Committee Day Sheet + Landscape A4 print, Course Assignments + Committee Rules, restrained `motion/react` + CSS transitions honoring `prefers-reduced-motion`, user-controlled illustrative public timetable, invisible UI in dense operational tables, and backend-derived dashboard telemetry.
