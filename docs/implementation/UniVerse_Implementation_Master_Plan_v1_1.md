# UniVerse — Implementation Master Plan

**Platform:** Separated Dual-Client Architecture — Standalone React Web (`apps/web/`, Admin Console & Public Entry) + Flutter Mobile (`lib/`, Android & iOS-compatible Student/Teacher App) + Supabase PostgreSQL/RLS/Edge Functions (`supabase/`) + Python 3.12.7 FastAPI / OR-Tools CP-SAT Engine (`engine/`)
**Authoritative Companion Docs:** [`AGENTS.md`](../../AGENTS.md) · [`CLAUDE.md`](../../CLAUDE.md) · [`WEB_ARCHITECTURE_DESIGN_BLUEPRINT.md`](../architecture/WEB_ARCHITECTURE_DESIGN_BLUEPRINT.md) · [`WEB_IMPLEMENTATION_ROADMAP.md`](../architecture/WEB_IMPLEMENTATION_ROADMAP.md) · [`docs/backend/README.md`](../backend/README.md)

---

## 0. Current Direction, Priorities & Permanent Constraints

### 0.1 Execution State Summary
1. **Phases 1–5 + Committee Matrix Enhancements (Implemented in Repository):**
   - Standalone React Web (`apps/web/`, Theme v3 `UniVerse Academic Ledger`) live on Cloudflare Pages Production (`https://universe-admin-exi.pages.dev`) & Staging (`https://universe-bfi.pages.dev`).
   - Immutable Course Distribution Contract (Phase 2a), persistent Distribution Board & section-scoped eligibility (Phase 2b), shared server-authoritative validation & Phase 3B OOXML parser (Phase 3), full `R1`–`R16`/`D1`–`D6` CP-SAT solver + 5-pool rooms + tri-semester isolation + daily bounds + dynamic Friday Jummah + 2-phase online minimization (Phase 4), and 5-Stage Committee Scheduling Workbench with Gates A–D, durable `solver_jobs`, archiving `publish_routine()`, and Archive v2b 1-click rollback (Phase 5) are **implemented and test-verified**.
   - Legacy Flutter Web (`web/`) and `lib/features/admin/` are **pruned** post-cutover.
2. **Active Horizon (Phase 6 & Enhancements):**
   - Hosted SQL promotion alignment (Staging → Production via SQL Editor per [`PHASE_4A1_AND_5B_SQL_PROMOTION_RUNBOOK.md`](../deployment/PHASE_4A1_AND_5B_SQL_PROMOTION_RUNBOOK.md)), minor RLS/rollback parity cleanup (`timetable_distribution_boards`), and next-wave feature enhancements.

### 0.2 Mandatory UI/UX Approval Gate
Before implementing any major new UI workflow, theme change, navigation overhaul, or layout redesign across `apps/web/` or `lib/`, present grounded design alternatives and trade-offs and wait for explicit owner approval. Small defect fixes preserving an approved design may proceed directly.

### 0.3 Permanent Project Constraints & Hard Guardrails
- **Separated Client Architecture:** All web & administrator work belongs exclusively in `apps/web/` (`UniVerse Academic Ledger`). Flutter Mobile (`lib/`, `Obsidian Orbit`) serves Students & Teachers (`ChangeNotifier` / `SafeChangeNotifier` + `GoRouter`). Never implement web or admin features in Flutter and never run `flutter build web`.
- **iOS Compatibility Preservation:** Active net-new iOS-only feature expansion is deferred, while **continuous iOS compatibility preservation is mandatory** (never remove or break iOS deep links `io.supabase.universe`/`com.example.universe`, URL schemes, or shared Supabase contracts).
- **No Supabase CLI in Agent Workflows:** Never install or run Supabase CLI locally; use the connected Supabase integration (read-only) or provide exact SQL for **Supabase Dashboard → SQL Editor**. *(Only the automated CI `local-database` job runs disposable local checks.)*
- **Hosted Services & Git Safety:** Production Supabase (`yxqyrjyzxitrgkhgauli`) is strictly protected against unauthorized agent mutations. Staging (`oqwvxplteqtlrhktsplj`) has zero outbound push webhook. Never run `git reset`, `git clean`, `git stash`, or `git push`.
- **PII & Workbook Safety:** Raw workbooks in `engine/routine generation files/` and `workbook/` are gitignored untrusted inputs; never mutate original bytes, execute macros, or commit PII/secrets.
- **Archive Exclusion Rule:** Do not scan or load `docs/archive/**` unless explicitly instructed by the user.

---

## 1. Documentation Hierarchy & Conflict Resolution

### 1.1 Selective Context-Loading Hierarchy
1. **Always-Loaded Global Rules:** [`AGENTS.md`](../../AGENTS.md) (Codex / Antigravity) or [`CLAUDE.md`](../../CLAUDE.md) (Claude Code).
2. **Relevant Master-Plan / Roadmap Section Only:** Read §2 (Current Baseline) and only the specific subsystem/phase section needed for the active task.
3. **Task-Scoped Skills (`.agents/skills/`):** Consult the Skill-Routing Table in `AGENTS.md` §4 / `CLAUDE.md` §5 and load **only** the matching row (plus at most one specialist reference under `.agents/skills/universe-implementation/references/`).
4. **Authoritative Subsystem Docs (On-Demand):**
   - Backend 5-file pack: [`docs/backend/README.md`](../backend/README.md) (`01`–`05`)
   - Committee policy baseline: [`18-committee-decisions-and-policy-baseline-2026-11-04.md`](../timetable-audit-2026-10-20/18-committee-decisions-and-policy-baseline-2026-11-04.md), [`16-committee-traceability-2026-11-04.md`](../timetable-audit-2026-10-20/16-committee-traceability-2026-11-04.md), [`02-workbook-and-rules.md`](../timetable-audit-2026-10-20/02-workbook-and-rules.md)
   - Engine & Deployment: [`engine/README.md`](../../engine/README.md), [`CLOUDFLARE_PAGES_AND_CUTOVER_RUNBOOK.md`](../deployment/CLOUDFLARE_PAGES_AND_CUTOVER_RUNBOOK.md), [`PHASE_4A1_AND_5B_SQL_PROMOTION_RUNBOOK.md`](../deployment/PHASE_4A1_AND_5B_SQL_PROMOTION_RUNBOOK.md), [`PROJECT_STRUCTURE.md`](../../PROJECT_STRUCTURE.md)

### 1.2 Precedence Order for Conflicts
1. Direct codebase & verified SQL/runtime truth
2. Explicit Product Owner decisions & committee baseline (`18-committee-decisions-and-policy-baseline-2026-11-04.md`)
3. Global entrypoints (`AGENTS.md`, `CLAUDE.md`) & active skills (`.agents/skills/`)
4. Living architecture & backend pack (`docs/backend/01`–`05`, `WEB_ARCHITECTURE_DESIGN_BLUEPRINT.md`, this Master Plan)
5. Historical snapshots & audits (`docs/archive/**` — lowest priority, excluded by default)

---

## 2. Current Platform Baseline & Verification Snapshot

- **Database (`supabase/`):** **42 `public.*` tables** across **27 SQL migrations** (`001`–`016` excluding `010`, plus `20261022140809` through `20261215000000`), **18 `public.*` + 20 `academic_private.*` functions** (all `SET search_path = ''`), RLS enabled on all 42 tables, bucket-scoped Storage policies + size/MIME limits across 4 buckets, and hardened `invite-admin` & `send-push` (with `B+C` split) Edge Functions.
- **Timetable Engine (`engine/`):** `Engine v2.0.0` (14 Python modules, 8 HTTP endpoints), Render 512 MB tuning (`SOLVER_WORKERS=1`, `SOLVER_MAX_MEMORY_MB=320`, `SOLVER_LINEARIZATION_LEVEL=0`, `MAX_CONCURRENT_SOLVES=1`), enforced admin JWT + 2027 `sb_` key support, OOXML preflight + `429` guards, durable `solver_jobs` + Storage persistence + startup orphan sweep, full `R1`–`R16`/`D1`–`D6` solver + 5-pool rooms + tri-semester isolation + 2-phase online minimization, dynamic Excel renderer, and Phase 3B OOXML parser (**36 test files** in `engine/tests/`).
- **Standalone React Web (`apps/web/`):** Theme v3 (`UniVerse Academic Ledger`), 14 live capability routes, Command Dashboard (`Scheduling Health`, 5-lens Explorer, `ScheduleComparisonCard`), Track 1 Routine Operations (Generate / Upload / Manage / Archive v2b rollback), Track 2 5-stage Committee Workbench (Gates A–D), Persistent Distribution Board & `DaySlotMatrixPicker` Quick Fill, Preflight Review Modals, `600s` default (`60–1200s`) scaled 25m polling + live `progress_detail` telemetry (**50 Vitest unit suites + 8 Playwright E2E specs**).
- **Flutter Mobile (`lib/`):** 139 Dart files across 9 Student/Teacher features, 2027 `sb_publishable_...` key default, co-teacher `teacher_codes` & `B+C` parity, `TeacherR8PreferenceService`, `AdminWebNoticeScreen` (**18 Dart test files**).
- **CI (`.github/workflows/validate.yml`):** 5 green jobs (`academic-domain`, `tools-and-functions`, `local-database`, `web-validate`, `flutter-validate`) + `sb_publishable_`-safe `supabase_keep_alive.yml`.

---

## 3. Phase 1 — Web Platform Separation & Auth Foundation *(Complete)*
- Separated browser administration into standalone React Web (`apps/web/`) with PKCE auth, hardened `invite-admin` implicit-to-PKCE hash bridge, `/access-required` mobile guidance for non-admins, and Cloudflare Pages `_headers` CSP + `_redirects`. Legacy Flutter Web (`web/`, `lib/features/admin/`) pruned post-cutover.

---

## 4. Phase 2a — Accepted Course Distribution Data Contract *(Complete)*
- `engine/distribution.py` + `supabase/migrations/20261106130000_course_distribution_contract.sql`: immutable SHA-256 `SourceWorkbook` (`course_distribution_sources`), single accepted revision guard (`course_distribution_revisions`), audited cell overlays across columns `A`–`L` from row 6 onward (`course_distribution_corrections`, optimistic `SQLSTATE 40001`), formula vs. cached-value verification on `J`/`L`, and automatic artifact invalidation (`course_distribution_artifacts`).

---

## 5. Phase 2b — Editable Course Distribution & Configuration Workspace *(Complete)*
- Delivered persistent Course Distribution Board (`public.timetable_distribution_boards`, `ManageCourseEligibilityPage.tsx`), section-scoped eligibility (`preferred_sections`, `section_constraint_mode`), live `catalog_courses` & `section_policies` CRUD (`20261127120000`), interactive `DaySlotMatrixPicker` with Quick Fill across Rooms (`booked_slots`, `available_slots`, `unavailable_days`, `calendar_pool`) & Faculty (`external_blocked_slots`, `available_slots`, `preferred_slots`, `avoided_slots`), and dynamic `timetable_settings` (`friday_jummah_period`, `schedule_external_cohorts`, `allow_theory_in_cse_labs`, `low_credit_cse_theory_consecutive`, `guest_pending_availability_mode`).

---

## 6. Phase 3 — Shared Validation, Safe Archiving & Phase 3B Parser *(Complete)*
- Server-authoritative preflight (`POST /api/timetable/validate-policy-readiness`, `engine/preflight.py`) and strictly non-mutating Phase 3B OOXML parser (`POST /api/timetable/parse-rendered-workbook`, `engine/parse_rendered.py`).
- Non-destructive archiving `publish_routine()` (`routine_versions.snapshot_rows` + `is_active = false`, zero `DELETE`) paired with 1-click PostgreSQL rollback `restore_routine_version()` (`20261127180000`).

---

## 7. Phase 4 — Committee Scheduling Requirements (`R1`–`R16` & `D1`–`D6` CP-SAT) *(Complete)*
- All committee rules (`R1`–`R16`, `D1`–`D6`, `CD1`) implemented across `engine/policy_constraints.py`, `engine/room_policy.py`, `engine/ingest.py`, `engine/solver.py`, and `engine/render.py`:
  - `R1`/`R2`/`D1` section 2-day weekends & batch off-day spread `<= 1`; `R3` universal gap integrity + hard min-2 / 2–5(6) section daily bounds.
  - `R4` external blocks; `R5` guest availability (`strict_whitelist` vs. `open_until_declared`); `R6`/`D4` adjunct distinct-course bands; `R7`/`D3` Hybrid permanent off-day resolution + 0–4(5) faculty daily cap; `R8` soft/strict preferred & avoided slots; `R9` SUST compactness.
  - `R10`/`R11` 5-pool unified rooms (`general`, `gallery`, `cse_lab`, `ecl_lab`, `physics_lab`) + CSE lab theory overflow + tri-semester isolation; `R12`/`D5` sessional credit counts & opt-in break crossing; `R13`/`D2` low-credit CSE theory consecutive vs. 1-slot + ML exception; `R14`/`R15` dynamic 6/7 slots, dynamic break, dynamic `friday_jummah_period` + Friday load minimization, and adaptive 2-phase 100% daytime exhaustion & online minimization.
  - `D6` structured outcomes (`OPTIMAL`, `FEASIBLE`, `INFEASIBLE`, `TIME_LIMIT_EXHAUSTED`, `UNKNOWN`, `INPUT_ERROR`), `conflicts[]` with `suggested_route`, and `soft_metrics` — never silently relaxing hard rules.

---

## 8. Phase 5 — Complete Routine Committee Workbench *(Complete)*
- 5-stage Track 2 workbench (`/admin/scheduling`: `Distribution Ledger` → `Policy Studio` → `Preflight & Readiness` → `Revision Solve` → `Review, Diff & Publish`) with 13-probe live Gates A–D unlocking, durable `public.solver_jobs` + Storage `.xlsx` recovery, slot-by-slot diff review, and guarded archiving publication.

---

## 9. Phase 6 — University-Wide Multi-Department Expansion & Future Enhancements *(Next Horizon)*
- Extend multi-department scheduling scopes, department-scoped `department_memberships` workflows, and faculty/student portal enhancements on top of the verified 42-table canonical catalog.
- Harden remaining minor hygiene items (tighten `timetable_distribution_boards` RLS to admin-only `TO authenticated`; add rollback SQL scripts for `20261205000000` & `20261206000000`) and enable native iOS Firebase/OAuth when iOS distribution is prioritized.

---

## 10. Specialist Roles & Coordination

### 10.1 Roles & Ownership (`.agents/skills/universe-implementation/references/`)
1. **Web Platform (`web-platform.md`):** Standalone React Web (`apps/web/`), PKCE + invite bridge, `_headers` CSP, Cloudflare Pages Env A/B, pruned Flutter Web boundary.
2. **Distribution & Workbench UI (`admin-distribution-ui.md`):** Course Distribution Studio, persistent Distribution Board, `DaySlotMatrixPicker`, Track 2 5-stage workbench, `R1`–`R16` policy controls.
3. **Scheduling & CP-SAT (`scheduling-cp-sat.md`):** `engine/` normalization, 5-pool room policy, `R1`–`R16` CP-SAT solver, 2-phase online minimization, dynamic rendering, Phase 3B parser, Render tuning.
4. **Backend & Data Integrity (`backend-data-integrity.md`):** 27-migration / 42-table Supabase schema, RLS & Storage hardening, Edge Functions, Staging → Production SQL promotion.
5. **Testing & Reliability (`testing-reliability.md`):** Targeted Vitest, Playwright, `pytest`, Deno, Flutter mobile tests, and 5-job GitHub Actions CI.

### 10.2 Coordination & Interoperability Protocol
All coding agents (**Antigravity**, **Claude Code**, **Codex**) share identical constraints, skill routing, and context-loading protocols via `AGENTS.md`, `CLAUDE.md`, and `.agents/skills/`.

---

## 11. Verification Strategy & Lean Execution

- Run targeted verification matching touched layers (`npm --prefix apps/web run typecheck/test/build/test:e2e`, `pytest engine/tests`, `deno test`, `flutter analyze` + `flutter test --exclude-tags visual_capture`, and `supabase/tests/*_verification.sql`).
- Never re-run full suites unrelated to the active change; always keep `.github/workflows/validate.yml` (all 5 jobs) green.

---

## 12. Testing Pyramid & Mandatory Scheduling Fixture Classes

### 12.1 Test Pyramid
- **React Web (`apps/web/`):** 50 Vitest unit/contract/contrast suites + 8 Playwright E2E specs.
- **Engine (`engine/tests/`):** 36 pytest suites covering domain, distribution, ingest, 5-pool rooms, `R1`–`R16` CP-SAT, daily bounds, Hybrid `R7`, durable jobs, Phase 3B parser, rendering, auth/CORS, and committee PDF test matrices.
- **Flutter Mobile (`test/`):** 18 Dart test suites covering auth/invite bridges, Obsidian Orbit contrast, 7-day schedules, co-teacher `teacher_codes` & `B+C` parity, and `AdminWebNoticeScreen`.
- **Supabase (`supabase/`):** 4 pgTAP suites, 4 rollback-safe RLS/security verification scripts, and 4 Deno Edge Function test files.

### 12.2 Mandatory Scheduling Fixture Classes
All solver/policy changes must preserve passing coverage across: feasible baseline, proven `D6` infeasibility, time-limit incumbent, `B+C` joint sections & co-teachers, `R4`/`R5` external/guest collisions, 5-pool rooms (`ECL`/`Physics` windows, CSE lab overflow, tri-semester isolation), `R12`/`R13` credit blocks & ML exception & `D5` break-crossing gate, `R1`/`R2` batch weekend spread, Hybrid `R7` & `R6` adjunct bands, hard min-2 & daily load caps (section 2–5/6, faculty 0–4/5), dynamic Friday Jummah & Friday minimization, 2-phase online minimization, and red-row / project-row ingest hygiene.

---

## 13. Authoritative Documentation Artifacts

- **Agent Entrypoints:** [`AGENTS.md`](../../AGENTS.md), [`CLAUDE.md`](../../CLAUDE.md)
- **Architecture & Roadmaps:** [`WEB_ARCHITECTURE_DESIGN_BLUEPRINT.md`](../architecture/WEB_ARCHITECTURE_DESIGN_BLUEPRINT.md), [`WEB_IMPLEMENTATION_ROADMAP.md`](../architecture/WEB_IMPLEMENTATION_ROADMAP.md), [`UniVerse_Implementation_Master_Plan_v1_1.md`](UniVerse_Implementation_Master_Plan_v1_1.md)
- **Backend Reference Pack:** [`docs/backend/README.md`](../backend/README.md) (`01`–`05`) & [`DATABASE_AND_ROUTINE_SYSTEM_ARCHITECTURE.md`](../../DATABASE_AND_ROUTINE_SYSTEM_ARCHITECTURE.md)
- **Committee Baselines:** [`18-committee-decisions-and-policy-baseline-2026-11-04.md`](../timetable-audit-2026-10-20/18-committee-decisions-and-policy-baseline-2026-11-04.md), [`16-committee-traceability-2026-11-04.md`](../timetable-audit-2026-10-20/16-committee-traceability-2026-11-04.md), [`02-workbook-and-rules.md`](../timetable-audit-2026-10-20/02-workbook-and-rules.md)
- **Runbooks & Index:** [`CLOUDFLARE_PAGES_AND_CUTOVER_RUNBOOK.md`](../deployment/CLOUDFLARE_PAGES_AND_CUTOVER_RUNBOOK.md), [`PHASE_4A1_AND_5B_SQL_PROMOTION_RUNBOOK.md`](../deployment/PHASE_4A1_AND_5B_SQL_PROMOTION_RUNBOOK.md), [`PROJECT_STRUCTURE.md`](../../PROJECT_STRUCTURE.md), [`engine/README.md`](../../engine/README.md), [`docs/backend-setup.md`](../backend-setup.md)

---

## 14. Immediate Next Steps

1. **Confirm Hosted SQL Parity:** Verify Staging (`oqwvxplteqtlrhktsplj`) and Production (`yxqyrjyzxitrgkhgauli`) against [`PHASE_4A1_AND_5B_SQL_PROMOTION_RUNBOOK.md`](../deployment/PHASE_4A1_AND_5B_SQL_PROMOTION_RUNBOOK.md) via `supabase/diagnostics.sql` and rollback-safe `supabase/tests/*_verification.sql`.
2. **Tighten Remaining Minor Hygiene:** Add a small hardening migration restricting `public.timetable_distribution_boards` SELECT to admin-only `TO authenticated` (with `revoke all from anon`) and add rollback SQL scripts for `20261205000000` & `20261206000000`.
3. **Begin Next Enhancement Wave:** Use the freshly synced `AGENTS.md`, `CLAUDE.md`, 17 `.agents/skills/` (including `scheduling-rule-registry-governance`), and `docs/backend/01`–`05` contracts as the accurate baseline for upcoming system enhancements.
