# UniVerse — Standalone React Web Implementation Roadmap

> **Document Role:** Delivery ledger and forward-looking enhancement guide for the standalone React Web application (`apps/web/`) and its coordinated Supabase/FastAPI backend.
> **Authoritative Companion Docs:** [`WEB_ARCHITECTURE_DESIGN_BLUEPRINT.md`](WEB_ARCHITECTURE_DESIGN_BLUEPRINT.md) · [`docs/backend/README.md`](../backend/README.md) · [`docs/deployment/CLOUDFLARE_PAGES_AND_CUTOVER_RUNBOOK.md`](../deployment/CLOUDFLARE_PAGES_AND_CUTOVER_RUNBOOK.md) · [`docs/deployment/PHASE_4A1_AND_5B_SQL_PROMOTION_RUNBOOK.md`](../deployment/PHASE_4A1_AND_5B_SQL_PROMOTION_RUNBOOK.md).

---

## Cross-Phase Delivery Map

| Phase / Wave | Scope Summary | Status | Key Verification Artifacts |
|---|---|---|---|
| **Phase 0** | Source verification, governance alignment, compatibility audit, Staging baseline | **Complete** | `WEB_SOURCE_VERIFICATION_REPORT.md`, `WEB_PHASE_0_COMPATIBILITY_AND_AUDIT_ADDENDUM.md` |
| **Phase 1** | Theme v3 **UniVerse Academic Ledger** (Light/Dark/System + X-Azure OKLCH), Public `/` 5-act storyboard, `LedgerMark`, Auth PKCE + `invite-admin` bridge, Capability Registry | **Complete** | `tokensContrast.test.ts`, `authHardening.test.tsx`, `oauthPkceFlow.test.tsx`, `phase1a.spec.ts` |
| **Phase 2** | Admin Command Dashboard (`Scheduling Health`, 5-lens Distribution Explorer, `ScheduleComparisonCard`), Rooms/Faculty/Course Assignments/Settings/Users/Broadcast/Resources/Profile CRUD | **Complete** | `adminDashboard.test.tsx`, `stage3DashboardTelemetry.test.tsx`, `phase2a.spec.ts`, `phase2b.spec.ts` |
| **Phase 3 (3A & 3B)** | Track 1 Operational Routine Console: 2D Matrix, Landscape A4 Committee Day Sheet print, Generate + Course Distribution Studio, Phase 3B `parse-rendered-workbook` Upload tab, Archive v2a/v2b direct Storage download + 2D preview + 1-click rollback | **Complete** | `phase3bUploadAndArchivePreview.test.tsx`, `routineArchiveService.test.ts`, `phase3.spec.ts`, `routine_archive.spec.ts` |
| **Phase 4 (Wave 2A/2B · Stages 5A–5C)** | Track 2 5-Stage Committee Workbench (Gates A–D), `catalog_courses` / `section_policies` / `policy_snapshots`, `validate-policy-readiness`, full `R1`–`R16`/`D1`–`D6` CP-SAT + Hybrid `R7`, durable `solver_jobs`, `teacher_codes text[]`, archiving `publish_routine()`, `restore_routine_version()`, `send-push` `B+C` split, Flutter Web (`web/`, `lib/features/admin/`) pruning | **Complete (Code & Tests)** *(Hosted SQL promotion owner-gated)* | `stage5aGateC.test.ts`, `stage5bSolverDiagnostics.test.tsx`, `stage5cGateDAndHybridR7.test.tsx`, `stage_5c_mobile_parity_test.dart`, `stage_5c_gate_d_rls_verification.sql` |
| **Phase 5** | Security hardening (`20261122160000` + `20261127220000`), FastAPI `ENGINE_AUTH_MODE=enforced` + `security_guards.py`, Render 512 MB tuning + orphan sweep, Cloudflare Pages Env A (`universe-bfi.pages.dev`) & Env B (`universe-admin-exi.pages.dev`), 5-job GitHub Actions CI | **Complete & Live** | `validate.yml`, `supabase_security_and_parity_verification.sql`, `final_wave2b_e2e_verification_report_2026-11-27.md` |
| **Phase 6 (Post-Wave 2B Committee & Tactile Polish)** | WS1/WS2 tactile UI overhaul + 4 verified team/advisor portraits, persistent Distribution Board (`timetable_distribution_boards`), section-scoped eligibility (`preferred_sections`), `DaySlotMatrixPicker` Quick Fill, dynamic `friday_jummah_period` + Friday minimization, 5-pool rooms + CSE lab theory overflow + tri-semester isolation, hard min-2 & daily load caps (section 2–5/6, faculty 0–4/5), 2-phase online minimization, non-timetabled project & red-row filtering, `600s` default / 20m scaled polling + live `progress_detail`, Spring 2027 clean reset/seed pipeline | **Complete (Code & Tests)** *(SQL migrations `20261201`–`20261215` follow owner-gated SQL promotion runbook)* | `cohesiveSchedulingPolicies.test.tsx`, `committeePdfConfigMatrix.test.tsx`, `solverHybridSemesterAndUi.test.tsx`, `spring2027ResetRedRowsAndIdempotency.test.tsx`, `2E_DYNAMIC_REGRESSION_AND_RULE_VERIFICATION_REPORT.md` |

---

## Completed Phase Summaries (Historical Delivery Record)

### Phase 0 — Source Verification, Governance & Staging Readiness *(Complete)*
- Audited `apps/web/`, `lib/`, `engine/`, and `supabase/` (`WEB_SOURCE_VERIFICATION_REPORT.md` findings `F-01`–`F-31`), confirmed `public.whitelists` table truth, verified React 19 npm compatibility, and isolated Staging (`oqwvxplteqtlrhktsplj`, zero push webhook).

### Phase 1 — Theme v3 Academic Ledger, Public Entry & Auth Hardening *(Complete)*
- Shipped full-parity **Crisp Daylight Light** + **X-Grade Carbon Obsidian Dark** + **X-Azure** OKLCH tokens (`tokens.css`), CSP-safe pre-paint `theme-init.js` + WAAPI View Transitions `ThemeProvider`/`ThemeSwitcher`, `LedgerMark` Architectural U-Bridge, 5-act `/` storyboard with verified 4-member team/advisor portraits (`teamAttribution.ts`, `public/images/team/`), PKCE + hardened `invite-admin` hash bridge (`supabase.ts`, `AuthProvider.tsx`), and `/access-required` mobile guidance.

### Phase 2 — Command Dashboard & Baseline Configuration *(Complete)*
- Delivered `/admin/dashboard` (`DashboardCommandHero`, `Scheduling Health` 0–100 `BentoGauge` + Room Coverage & Room-Slot Load sub-metrics, 5-lens `RoutineDistributionExplorer`, `ConfiguredInputsPipeline`, `GovernanceLedgerCard`, `ScheduleComparisonCard`) and full CRUD across Rooms, Faculty, Course Eligibility, Courses, Batches, Settings, Users, Broadcasts, Resources, and 3-zone Admin Profile.

### Phase 3 — Track 1 Operational Routine Console & Archive v2b *(Complete)*
- Delivered `AcademicTimetableMatrix`, Landscape A4 `CommitteeDaySheetView`, in-browser Course Distribution Studio (`distributionXlsxBuilder.ts`), preflight scanners/modals (`ImportMissingFacultyModal`, `CourseRoomPoolReviewModal`), Phase 3B non-mutating `.xlsx` upload (`POST /api/timetable/parse-rendered-workbook` / `UploadRoutineTab.tsx`), and Archive v2b (`RoutineArchiveTab.tsx`: direct Storage downloads, 2D Grid Preview, and 1-click PostgreSQL `restore_routine_version()` rollback).

### Phase 4 — Track 2 Committee Scheduling Workbench (Stages 5A–5C · Gates A–D) *(Complete)*
- Unlocked all 5 stages (`DistributionLedgerStage`, `PolicyStudioStage`, `PreflightReadinessStage`, `RevisionSolveStage`, `ReviewDiffPublishStage`) via 13 bounded probes (`schedulingCapabilities.ts`), wired Gate C persistent catalogs & `PolicySnapshot` (`20261127120000`, `POST /api/timetable/validate-policy-readiness`), Gate D durable `public.solver_jobs`, `routines.teacher_codes text[]`, non-destructive archiving `publish_routine()`, `send-push` `B+C` split, Flutter Mobile `sb_publishable_` key & co-teacher parity, and pruned legacy Flutter Web (`web/`, `lib/features/admin/`).

### Phase 5 — Security Hardening, Cutover & CI/CD *(Complete & Live)*
- Promoted Phase 5B RLS & Storage hardening (`20261122160000`) + Security & Bucket Parity (`20261127220000`), enforced FastAPI JWT/CORS/OOXML/`429` guards + Render 512 MB tuning + startup orphan sweep, deployed Cloudflare Pages Env A (`https://universe-bfi.pages.dev`) & Env B (`https://universe-admin-exi.pages.dev`) with strict `_headers` CSP, and enabled 5-job GitHub Actions CI (`.github/workflows/validate.yml`).

### Phase 6 — Committee Scheduling Rules, Tactile Craft & Cloud Scaling *(Complete)*
- Added persistent Distribution Board (`timetable_distribution_boards`), section-scoped eligibility (`preferred_sections`, `section_constraint_mode`), `DaySlotMatrixPicker` Quick Fill, dynamic `friday_jummah_period` + Friday load minimization, unified 5-pool rooms + CSE lab theory overflow (`allow_theory_in_cse_labs`) + tri-semester room isolation (`calendar_pool`), hard min-2 & daily load caps (section 2–5/6, faculty 0–4/5), 2-phase online minimization, non-timetabled project & red-row exclusion, `schedule_external_cohorts`, `low_credit_cse_theory_consecutive` + `theory_slot_mode` + ML exception, `600s` default (`60–1200s` slider) with scaled 25m polling & live `progress_detail` telemetry, and the Spring 2027 clean reset/seed generator (`engine/tools/generate_spring_2027_seed.py`).

---

## Next Enhancement Horizon (Actionable Follow-Ups)

1. **Hosted SQL Promotion Alignment:** Follow [`docs/deployment/PHASE_4A1_AND_5B_SQL_PROMOTION_RUNBOOK.md`](../deployment/PHASE_4A1_AND_5B_SQL_PROMOTION_RUNBOOK.md) to confirm/promote any unapplied Wave B/C migrations (`20261127120000`–`20261215000000`) on Staging → Production via Supabase Dashboard SQL Editor.
2. **Minor Security & Rollback Parity Hygiene:** Tighten `public.timetable_distribution_boards` RLS (`read_all` `using (true)` → admin-only `TO authenticated` + `revoke all from anon`) and add rollback SQL scripts in `supabase/reconciliation/` for `20261205000000` and `20261206000000`.
3. **Multi-Department Expansion & Future Enhancements:** Extend scoped multi-department publishing, optional teacher self-service R8 RLS (if approved), and iOS Firebase/OAuth enablement when native iOS release is prioritized.
