# Dynamic End-to-End Prompt for Claude Code — UniVerse Rule Registry & Cross-Stack Harmonization

> **How to Use:** Paste the prompt block below directly into **Claude Code** (or tell Claude Code: *"Read and execute the prompt in `docs/audit/CLAUDE_RULE_HARMONIZATION_E2E_PROMPT.md`."*).
> **Prerequisites Already in Repo:**
> - [`.agents/skills/scheduling-rule-registry-governance/SKILL.md`](../../.agents/skills/scheduling-rule-registry-governance/SKILL.md)
> - [`docs/audit/SYSTEM_RULES_EXACT_INVENTORY.md`](SYSTEM_RULES_EXACT_INVENTORY.md)

---

```markdown
You are executing a high-precision, end-to-end **Rule Registry & Cross-Stack Consistency Harmonization** across UniVerse (`engine/`, `supabase/`, `apps/web/`, `lib/`, and `docs/`) to prepare the application for Routine Board Committee handover and future rule expansion.

## 0. Mandatory Pre-Flight Reading (Load Before Planning or Editing)
Read ONLY these authoritative files first (do NOT scan `docs/archive/**`):
1. `CLAUDE.md` (all permanent constraints, git safety, no Supabase CLI, Flutter Web pruned policy, Mandatory UI/UX Approval Gate).
2. `.agents/skills/scheduling-rule-registry-governance/SKILL.md` (the canonical 7-domain extensible taxonomy `CAL`/`SEC`/`FAC`/`CRS`/`RM`/`ING`/`GOV`, registry schema, lifecycle protocol, and committee UI naming rules).
3. `docs/audit/SYSTEM_RULES_EXACT_INVENTORY.md` (the verified baseline of all current explicit & unnumbered rules and every discrepancy discovered).
4. Required companion skills from `CLAUDE.md` §5:
   - `.agents/skills/ui-backend-policy-correlation/SKILL.md`
   - `.agents/skills/backend-evolution-and-resilience/SKILL.md`
   - `.agents/skills/fullstack-verification-and-ci/SKILL.md`
   - `.agents/skills/react-web-academic-design-system/SKILL.md` (for React Web UI surfaces)

## 1. Non-Negotiable Safety & Lossless Invariants
1. **ZERO Rule Loss & ZERO Fabrication:** Every single currently enforced hard constraint, soft objective, preflight check, validation counter, ingest exclusion, security guard, and DB constraint in `SYSTEM_RULES_EXACT_INVENTORY.md` MUST remain 100% functionally intact. Do NOT weaken, drop, or silently relax any rule, and do NOT invent any rule that lacks real backend enforcement.
2. **Backward Compatibility (Expand–Contract):**
   - Preserve all existing JSON violation keys (`r1_section_weekend_violations`..`r14_room_window_violations`, `faculty_daily_cap_violations`, `section_daily_cap_violations`, `section_min_daily_violations`, `section_daily_span_violations`, `tri_semester_room_pool_violations`, and the 20 base `_validate` counters) so stored `timetable_runs.validation` JSONB history, existing tests, and live clients never break.
   - Emit canonical `rule_id` (e.g., `"FAC-04"`) alongside backward-compatible `legacy_rule` / `legacy_ids` (e.g., `["R7", "D3"]`) in structured preflight/conflict payloads.
   - **Never** perform destructive PostgreSQL column renames (`friday_no_p4`, `off_days`, etc.) or break Flutter Mobile (`lib/`) Android/iOS compatibility.
3. **No Supabase CLI & Hosted Protection:** Never run Supabase CLI or mutate hosted Staging (`oqwvxplteqtlrhktsplj`) or Production (`yxqyrjyzxitrgkhgauli`). If any additive SQL migration is genuinely needed, author the migration + rollback SQL + `BEGIN ... ROLLBACK` verification script for owner-executed **Supabase Dashboard → SQL Editor** promotion.
4. **Git & Workspace Hygiene:** Never run `git reset`, `git clean`, `git stash`, or `git push`. Never touch raw gitignored `.xlsx` workbooks.
5. **Mandatory UI/UX Approval Gate (Pause Before Wave 4 UI Layout Changes):** Before modifying visible admin UI layout/pillar grouping in `apps/web/` (Wave 4), present a concise summary of the unified 7-domain layout & badge presentation (with any relevant trade-offs) and ask for explicit approval if you are altering layout structure beyond pure copy/data-binding fixes.

---

## 2. Dynamic End-to-End Execution Waves

Inspect the live codebase files before each wave so every edit matches the exact current symbols and tests.

### Wave 1 — Single-Source-of-Truth Canonical Rule Registry (`engine/` + `apps/web/` + Cross-Stack Parity Test)
1. Create **`engine/rule_registry.py`** implementing the complete canonical 7-domain registry (`CAL-01..06`, `SEC-01..06`, `FAC-01..08`, `CRS-01..06`, `RM-01..08`, `ING-01..06`, `GOV-01..05` — verify exact count dynamically against live `engine/` code so ZERO live rules are omitted!).
   - Each entry must include: `id`, `domain`, `title`, `short_label`, `legacy_ids`, `enforcement` (`"hard" | "soft" | "hybrid" | "gate" | "ingest"`), `status` (`"active"`), `summary`, `configurable_at`, `preflight_check_ids`, `conflict_codes`, `violation_keys`, `soft_metric_keys`, and `db_targets`.
   - Export helpers: `get_rule(rule_id)`, `resolve_legacy_rule(legacy_id)`, `rule_for_violation_key(key)`, `rule_for_conflict_code(code)`, `rule_for_preflight_check(check_id)`, and `export_registry_snapshot()`.
2. Create **`apps/web/src/core/rules/ruleRegistry.ts`** mirroring the exact canonical domains, rule IDs, titles, legacy cross-references, violation-key labels, and lookup helpers (`getRuleById`, `getRuleForViolationKey`, `getRuleForLegacyOrCanonical`, `getRulesByDomain`, `formatRuleBadge`).
3. Add **automated cross-stack parity tests** in both `engine/tests/test_rule_registry_parity.py` and `apps/web/tests/unit/ruleRegistryParity.test.ts` that assert:
   - All canonical IDs match `^(CAL|SEC|FAC|CRS|RM|ING|GOV)-\d{2}$` with zero duplicates.
   - Every key emitted by `engine/policy_constraints.py::validate_policy_compliance` (`policy_violations`), every `engine/solver.py::_validate` blocking counter, every `engine/preflight.py` `check_id`, and every `make_conflict` `code` is registered in `engine/rule_registry.py` (CI fails immediately if anyone adds an unmapped rule or violation key in the future!).
   - Python and TypeScript registries stay 100% synchronized in IDs, domains, legacy IDs, and violation-key mappings.

### Wave 2 — Engine (`engine/`) Harmonization Without Breaking Existing Contracts
1. Inspect `engine/preflight.py`, `engine/policy_constraints.py`, `engine/solver.py`, `engine/room_policy.py`, `engine/ingest.py`, and `engine/parse_rendered.py`.
2. Wire `preflight.py` checks and `policy_constraints.py::make_conflict(...)` through `engine/rule_registry.py`:
   - Attach canonical `rule_id` (e.g., `"FAC-04"`, `"CRS-05"`, `"FAC-07"`, `"SEC-04"`, `"GOV-02"`, `"ING-01"`) and `legacy_ids` alongside existing response fields so neither existing tests nor older payloads break.
   - Replace ad-hoc ALL-CAPS / bare-decision tags (`COURSE_ELIGIBILITY`, `FACULTY_DAILY_CAP`, `SECTION_DAILY_CAP`, bare `D6`, bare `CD1`) with canonical registry IDs (keeping backward-compatible aliases where tests or callers check `legacy_rule` / `rule`, and updating engine unit tests cleanly where appropriate).
3. Verify zero solver math/constraint regressions by running the full `engine/tests/` suite.

### Wave 3 — Database (`supabase/`) Audit & Non-Breaking Alignment
1. Inspect all `supabase/migrations/` check constraints, RPC `RAISE EXCEPTION` messages, and table comments referenced in `SYSTEM_RULES_EXACT_INVENTORY.md`.
2. **Do NOT rename existing columns or break live mobile/web queries.** Only author an additive SQL migration if strictly required (for example, if any DB comment/RPC error text contradicts the harmonized rules, or if the owner asks to bundle the `timetable_distribution_boards` RLS tightening). If zero SQL schema changes are needed, explicitly document why DB contracts remain cleanly compatible via `db_targets` in the registry.

### Wave 4 — React Web (`apps/web/`) Complete UI Harmonization & Contradiction Resolution
*(Check Mandatory UI/UX Approval Gate before altering page pillar layouts; present a concise preview of unified 7-domain presentation if changing layout structure.)*
1. **Unify Policy Pillars & Rule Copy From `ruleRegistry.ts`:**
   - Replace hardcoded duplicate rule lists across `TimetableSettingsPage.tsx` (currently 4 pillars stopping at `R15` and mis-bundling `max 5 classes/day` under `R6`), `PolicyStudioStage.tsx` (currently 2 sections with zero IDs in Live vs. 5 pillars in Preview), `PreflightReadinessStage.tsx`, and `SolverDiagnosticsPanel.tsx` so **every surface** pulls plain-English titles, unified canonical domain groups, canonical badges (`CAL-*`, `SEC-*`, `FAC-*`, `CRS-*`, `RM-*`, `ING-*`, `GOV-*`), and subtle legacy tooltips (*Ref: R7 / D3*) from `ruleRegistry.ts`.
   - Ensure **no unnumbered mystery rule cards** remain alongside numbered cards in `GenerateRoutineTab.tsx`, `SolverDiagnosticsPanel.tsx`, `ManageFacultyPage.tsx`, `ManageRoomsPage.tsx`, `StagedCoursesReferencePage.tsx`, `StagedBatchesReferencePage.tsx`, or `ManageCourseEligibilityPage.tsx`.
2. **Fix Every Concrete Contradiction & UI Bug Found in the Audit:**
   - **R12 (`CRS-01`) 1.0-Credit Lab Copy Fix:** Replace stale `1–1.5 Cr = 2/wk` strings in `TimetableSettingsPage.tsx` and `schedulingPreviewFixtures.ts` with the actual enforced mapping (`1.0 cr -> 1/wk`, `1.5 cr -> 2/wk`, `2.0 cr -> 3/wk`).
   - **Dynamic Friday Jummah (`CAL-03`) Copy Fix:** Eliminate hardcoded `"Friday P4"` text in `RoutineDistributionExplorer.tsx`, `ReviewDiffPublishStage.tsx`, `PublicAuthLayout.tsx`, and `schedulingPreviewFixtures.ts` — derive the label dynamically from `timetable_settings.friday_jummah_period` (with clean fallback when unset or disabled).
   - **Hybrid Permanent Off-Days (`FAC-04`) Banner & Form Warning Fix:**
     - Fix `AdminDashboardPage.tsx` advisory banner copy so it accurately matches `evaluateR7FacultyPolicy` (Hybrid auto-resolution allows `0–1` undeclared off-days; advisories flag unauthorized `3` or `>3` off-days).
     - Fix the unreachable `n === 3` warning branch in `ManageFacultyPage.tsx` so unauthorized 3-off-day selections surface clearly in the alert box.
   - **Preferred Strict Window (`FAC-05`) Label Parity:** Show the consistent canonical badge (`FAC-05`) on BOTH Soft Preference, Strict Exclusive Window, and Avoided Slots in `ManageFacultyPage.tsx`.
   - **`validationGate.ts` & `GenerateRoutineTab.tsx` Complete Policy Coverage:**
     - Drive `POLICY_VIOLATION_LABELS` directly from `ruleRegistry.ts` so all **19** engine `policy_violations` keys are mapped (adding the 4 previously missing keys: `section_daily_cap_violations`, `section_min_daily_violations`, `section_daily_span_violations`, `tri_semester_room_pool_violations`).
     - Fix `GenerateRoutineTab.tsx`'s expandable Validation Ledger so `policyViolations` rows actually render inside the expanded body (matching the header failure count!).
   - **Section Gap (`SEC-03`) & Faculty Daily Cap (`FAC-07`) Consistency:** Separate `FAC-07` (`max 5 classes/day`) cleanly from `FAC-03` (Adjunct day bands) in the Settings ledger; align `dashboardMetrics.ts`'s `sectionGapBreachCount` threshold with the configured/canonical `SEC-03` policy gap bound (documenting clearly if `>1` vs `>2`).
   - **Consistent Room Pool & Calendar Naming:** Harmonize `"General Classroom"` vs `"Theory Room"` across `ManageRoomsPage.tsx` / `roomsService.ts` / `CourseRoomPoolReviewModal.tsx` and harmonize `"Trimester"` vs `"Tri-Semester"` UI labels cleanly without breaking DB enum values (`"trimester"` in `section_policies`, `"tri_semester"` in `timetable_rooms`).
   - **Keep `R16` / `GOV-02` & `CD1` / `ING-01` Visible & Accurate:** Replace mismatched `R1–R15` vs `R1–R16` range strings with canonical registry coverage.

### Wave 5 — Flutter Mobile (`lib/`) Safe Parity Cleanup (Android & iOS)
1. Inspect `lib/features/profile/screens/profile_screen.dart`, `lib/shared/widgets/weekly_schedule_view.dart`, and `lib/core/models/admin_catalog_models.dart`.
2. Update user-facing mobile copy (`profile_screen.dart`: `R1/R2`, `R6/R7`, `R8` labels → clear plain-English committee-consistent wording with canonical codes `SEC-01/SEC-02`, `FAC-03/FAC-04`, `FAC-05` where helpful, keeping existing `TeacherR8PreferenceService` class/API backward compatible).
3. Ensure `weekly_schedule_view.dart` does not show misleading hardcoded Jummah times if schedule/break metadata differs (preserve existing 7-day & Jummah tests cleanly).
4. Fix stale legacy credit/rule strings (`1.0 cr -> 2`, `3.0 cr -> 3/wk`) in `lib/core/models/admin_catalog_models.dart` (without breaking any imports or tests).

### Wave 6 — Full-Stack Verification & Documentation Sync
Run and report exact pass/fail output for every touched layer:
1. **Engine:** `Set-Location engine; .\.venv\Scripts\python.exe -m pytest tests -q` (including the new `test_rule_registry_parity.py`).
2. **React Web:** `npm --prefix apps/web run typecheck`, `npm --prefix apps/web test`, `npm --prefix apps/web run build` (and `npm --prefix apps/web run test:e2e` if routes/UI layouts changed).
3. **Flutter Mobile:** `flutter analyze` and `flutter test --exclude-tags visual_capture`.
4. **Edge Functions (if touched):** `deno test supabase/functions/send-push/webhook_auth_test.js supabase/functions/send-push/audience_test.js` and `invite-admin` tests.
5. **Docs Sync:** Update `docs/audit/SYSTEM_RULES_EXACT_INVENTORY.md` (marking harmonization complete with exact canonical-to-legacy crosswalk) and `docs/backend/02_TIMETABLE_ENGINE_AND_SOLVER_ARCHITECTURE.md` so all docs reflect the unified registry.

## 3. Final Handoff Format
Report:
1. Complete Canonical-to-Legacy Crosswalk Table (`CAL-*`..`GOV-*` ↔ `R1`–`R16`/`D1`–`D6`/`CD1`/previously unnumbered).
2. Exact files changed per layer (`engine/`, `apps/web/`, `lib/`, `supabase/` if any, `docs/`).
3. List of every contradiction/bug resolved.
4. Exact verification commands run and pass counts (plus `git status --short` and `git diff --check`).
```
