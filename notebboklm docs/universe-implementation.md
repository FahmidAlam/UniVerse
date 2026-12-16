---
name: universe-implementation
description: Use when coordinating multi-layer UniVerse work across React Web (apps/web/), Course Distribution & Committee Workbench, Python CP-SAT solver (engine/), Supabase SQL/RLS (supabase/), or cross-client backend evolution.
---

# UniVerse Implementation Coordinator Skill

Coordinate multi-layer UniVerse engineering across **Standalone React Web (`apps/web/`)**, **Flutter Mobile (`lib/`)**, **FastAPI + OR-Tools CP-SAT (`engine/`)**, and **Supabase PostgreSQL/RLS (`supabase/`)**.

## Operating Rules

1. **Ground Truth & Current Architecture Baseline:**
   - Start from [`AGENTS.md`](../../../AGENTS.md) / [`CLAUDE.md`](../../../CLAUDE.md).
   - **Live Platform Topology:** Standalone React Web (`apps/web/`, Theme v3 `UniVerse Academic Ledger`) on Cloudflare Pages Environment B Production (`https://universe-admin-exi.pages.dev` → Production Supabase `yxqyrjyzxitrgkhgauli`) and Environment A Staging (`https://universe-bfi.pages.dev` → Staging Supabase `oqwvxplteqtlrhktsplj`); Render FastAPI (`https://universe-timetable-engine.onrender.com`, `Engine v2.0.0`, `ENGINE_AUTH_MODE=enforced`, Render 512 MB tuning `SOLVER_WORKERS=1`/`SOLVER_NUM_WORKERS=1`/`SOLVER_MAX_MEMORY_MB=320`/`SOLVER_LINEARIZATION_LEVEL=0`/`MAX_CONCURRENT_SOLVES=1`, startup orphan-job sweep, 2027 `sb_secret_...` compatibility, OOXML/rate-limit guards, and durable Postgres `public.solver_jobs` + Storage `timetables` persistence).
   - **Implemented Core Capabilities:** 42 `public.*` tables across 27 migrations (`001`–`016` excluding `010`, plus `20261022140809` through `20261215000000`), Gate A–D Committee Scheduling Workbench, persistent Course Distribution Board (`timetable_distribution_boards`) & section-scoped Course Eligibility (`preferred_sections`), 5-pool unified rooms + CSE lab theory overflow (`allow_theory_in_cse_labs`) + tri-semester room isolation (`calendar_pool`), full `R1`–`R16`/`D1`–`D6`/`CD1` CP-SAT solver + Hybrid `R7`/`R6`/`R5` off-day resolution, hard min-2 / 2–5(6) section & 0–4(5) faculty daily load bounds, dynamic `friday_jummah_period` + Friday load minimization, 2-phase 100% daytime exhaustion & online minimization, `600s` default (`60–1200s` slider, scaled polling up to 25m ceiling) with live `progress_detail` telemetry, `DaySlotMatrixPicker` Quick Fill, `Scheduling Health` (`0–100`) dashboard gauge + 5-lens Distribution Explorer + `ScheduleComparisonCard`, non-destructive archiving `publish_routine()` + 1-click `restore_routine_version()`, co-teacher `routines.teacher_codes text[]` + `send-push` joint-section `B+C` fan-out, and pruned Flutter Web (`web/`, `lib/features/admin/`).
   - Consult [`docs/architecture/WEB_IMPLEMENTATION_ROADMAP.md`](../../../docs/architecture/WEB_IMPLEMENTATION_ROADMAP.md) and [`docs/implementation/UniVerse_Implementation_Master_Plan_v1_1.md`](../../../docs/implementation/UniVerse_Implementation_Master_Plan_v1_1.md) (only the relevant subsystem/phase section).
   - **Archive Exclusion:** Never scan or load `docs/archive/**` unless explicitly requested by the user.
2. **Platform, Security & Verification Invariants:**
   - **Web vs. Mobile Split:** All web/admin work belongs exclusively in `apps/web/` (**UniVerse Academic Ledger**). Flutter Mobile (`lib/`, **Obsidian Orbit**) serves Android and iOS Students/Teachers (continuous iOS compatibility is mandatory). Legacy Flutter Web (`web/`, `lib/features/admin/`) is **pruned**; mobile admins route to `AdminWebNoticeScreen`.
   - **Mandatory UI/UX Approval Gate:** Present grounded alternatives and wait for explicit owner approval before major UI/workflow redesigns. Load only the matching skills from the routing table in [`AGENTS.md`](../../../AGENTS.md) / [`CLAUDE.md`](../../../CLAUDE.md).
   - **Companion Core Skills:** Enforce [`system-security-and-hardening`](../system-security-and-hardening/SKILL.md) on all auth/RLS/Storage/API/CI boundaries, [`backend-evolution-and-resilience`](../backend-evolution-and-resilience/SKILL.md) on migrations/RPCs/contracts/durable jobs, [`scheduling-rule-registry-governance`](../scheduling-rule-registry-governance/SKILL.md) whenever adding/editing/surfacing any scheduling or validation rule, and [`fullstack-verification-and-ci`](../fullstack-verification-and-ci/SKILL.md) before handoff.
   - **No Supabase CLI & Hosted Safety:** Never install or run Supabase CLI locally. Never mutate Production (`yxqyrjyzxitrgkhgauli`), Staging (`oqwvxplteqtlrhktsplj`), Render, or Cloudflare without explicit owner authorization.
   - **Single-Writer & Git Safety:** Keep gitignored workbooks (`engine/routine generation files/*.xlsx`, `workbook/*.xlsx`), `.env.local`, `dart_defines.json`, and uncommitted work safe; never run `git push`, `git reset`, `git clean`, or `git stash`.
3. **Selective Specialist Loading:**
   - Load **only the single role reference** below matching your task (never all five at once).
   - Load [`18-committee-decisions-and-policy-baseline-2026-11-04.md`](../../../docs/timetable-audit-2026-10-20/18-committee-decisions-and-policy-baseline-2026-11-04.md) or [`16-committee-traceability-2026-11-04.md`](../../../docs/timetable-audit-2026-10-20/16-committee-traceability-2026-11-04.md) only when working on workbook semantics (`CD1`) or `R1`–`R16` / `D1`–`D6` solver rules.

## Specialist Role References (Load Only One Per Task)

- [Web Platform, Cloudflare Deployment & Pruned Flutter Web Boundary](references/web-platform.md) — `apps/web/` routing, PKCE + invite bridge, `_headers` CSP, Cloudflare Pages Env A/B, and mobile-only Flutter boundary.
- [Course Distribution Studio & Committee Workbench UI](references/admin-distribution-ui.md) — `CD1` columns `A`–`L`, persistent distribution boards, `DaySlotMatrixPicker` Quick Fill, `R1`–`R16` policy controls, and Gates A–D.
- [Scheduling & CP-SAT Engine](references/scheduling-cp-sat.md) — `engine/distribution.py`, `engine/ingest.py`, 5-pool `room_policy.py`, `R1`–`R16` `policy_constraints.py`, 2-phase `solver.py`, `render.py`, `parse_rendered.py`, `auth.py`, and durable `job_store.py`.
- [Backend, Supabase SQL & RLS Integrity](references/backend-data-integrity.md) — 27-migration / 42-table schema, RLS & Storage hardening, Gate C/D & Dec 2026 contracts, and Staging → Production SQL promotion.
- [Testing & Full-Stack Verification](references/testing-reliability.md) — Targeted verification across Vitest, Playwright E2E, `pytest`, Deno Edge tests, `flutter analyze`/`test`, and 5-job GitHub Actions CI.
