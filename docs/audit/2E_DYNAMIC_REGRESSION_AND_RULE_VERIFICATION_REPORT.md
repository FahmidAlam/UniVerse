# 2E Dynamic Regression, Committee Rule Verification, Eligibility Remodeling & Mathematical Proof Report

**Date:** 2026-12-06  
**Scope:** React Web (`apps/web/`), Supabase additive contracts (`supabase/migrations/`), Python FastAPI OR-Tools CP-SAT Engine (`engine/`), and dual-workbook real E2E verification (`workbook/Main_Distribution_Summer25.xlsx` & `workbook/new/Main_Distribution_Fall 2026.xlsx`).

---

## 1. Committee Rule Matrix (`docs/Routine Generation System.pdf`)

Every scheduling rule from `docs/Routine Generation System.pdf` (R1–R16) and confirmed committee policy decisions (D1–D6, CD1) was audited across UI, DB/services, and the CP-SAT solver:

| Rule | PDF Requirement | Engine & UI Status | Findings & Fixes Applied |
| :--- | :--- | :--- | :--- |
| **R1 / D1** | Two consecutive weekend days off per section (independent per section via default + override) | **Verified (Hard)** | Enforced in `policy_constraints.py` + `batchesService.ts`; proven on Fall 2026 with independent staggered weekends across batches. |
| **R2 / D1** | Equal weekly days off within a batch (max ±1 day spread) | **Verified (Hard)** | Enforced via `batch_max_off_day_spread` in `policy_constraints.py`. |
| **R3** | No 2-slot consecutive gaps between classes for any section | **Verified (Hard)** | Enforced in `policy_constraints.py`; single-slot holes tracked in `soft_metrics.r3_single_slot_holes`. |
| **R4** | Block CSE faculty periods committed to other departments | **Verified (Hard)** | Enforced via `external_blocked_slots` + `slot_overlaps_window` in `room_policy.py` & `policy_constraints.py`. |
| **R5** | Guest / external faculty strictly within declared available slots (undeclared = zero) | **Verified (Hard)** | Enforced in `check_presolve_inputs()` (`guest_missing_availability`) and `session_slot_allowed_by_teachers_and_rooms()`. |
| **R6 / D4** | Workload distribution by faculty category (`Adjunct`: 2 courses → ≤2d, 3 → 3–4d, 4+ → 4–5d; counted by **distinct assigned courses**, applies to **all adjunct faculty**) | **Verified & UI Copy Fixed** | Engine enforces R6 on **all** `employment_type == 'adjunct'` (regardless of `is_sust_adjunct`). **Fixed UI copy confusion** in `ManageFacultyPage.tsx`, where R6 bands were previously nested inside the `SUST Adjunct Compactness (R9)` switch subtitle. R6 now displays as a dedicated Adjunct notice for all adjuncts, separated cleanly from the SUST-only R9 switch. |
| **R7 / D3** | Permanent faculty 2–3 weekly off-days (2 default, 3 with explicit authorization; Hybrid auto-resolve when undeclared) | **Verified (Hard)** | Enforced in `policy_constraints.py` + `evaluateR7FacultyPolicy` + Hybrid R7 auto-resolution verified on Fall 2026. |
| **R8** | Prioritize individual faculty preferred day/time slots | **Verified (Soft)** | Enforced via `preferred_slots` + `faculty_preference_weight` and reported in `r8_faculty_preferences`. |
| **R9** | Traveling SUST adjunct compactness (single half-day before/after break + max 2-slot daily gap) | **Verified (Soft break split + Hard max gap)** | Scoped strictly to `is_sust_adjunct == True` in `policy_constraints.py`; UI copy in `ManageFacultyPage.tsx` updated to state SUST-only scope unambiguously. |
| **R10** | EEE-owned ECL laboratories strictly within declared available slots | **Verified (Hard)** | Enforced via `room_pool_role == 'ecl_lab'` + `is_ecl_room` + `room_is_open_at`. |
| **R11** | Physics lab courses exclusively in Physics Lab within declared availability | **Verified (Hard)** | Enforced via `classify_lab_kind` + `is_physics_lab_course` + `is_physics_lab_room`; verified on Fall 2026 (`PHY-1272` → 12/12 sessions in `Physics Lab`). |
| **R12 / D5** | Sessional weekly counts (1–1.5 cr = 2/wk; 2 cr = 3/wk; consecutive same-lab pair preferred; break-crossing only with explicit permission) | **Verified (Hard count + Soft pair)** | Enforced in `policy_constraints.py` with explicit `allow_sessional_across_break` flag. |
| **R13 / D2** | 1 / 1.5 / 2 credit CSE theory: 2 weekly classes, same day, consecutive slots, same room | **Verified (Hard)** | Enforced in `policy_constraints.py` (`r13_block_oids`). |
| **R14** | Dynamic active classroom pool per semester | **Verified (Hard)** | Driven dynamically from active `timetable_rooms` / `config.rooms`. |
| **R15** | Flexible 6-slot or 7-slot daily grid with dynamic midday break & Friday Jummah hard block | **Verified (Hard)** | Driven dynamically via `resolveBreakColumnLayout` + `friday_jummah_period`. |
| **R16 / CD1** | UI-level configuration flexibility & Course Distribution authority | **Verified & Remodeled** | Persistent **Distribution Board** + one-time **Resolve & Save to Eligibility** workflow with explicit Rigid (`required`) vs. Soft (`preferred`) strictness. |

---

## 2. R6 Adjunct & Course Eligibility Remodeling Summary

### A. R6 vs. R9 Separation (`ManageFacultyPage.tsx`)
- **Before:** The R6 day-spread bands `(R6 bands: 2→2d, 3→3–4d, 4+→4–5d)` appeared inside the `SUST Adjunct Compactness (R9)` toggle subtitle, implying R6 applied only to SUST adjuncts.
- **After:** When `employment_type === "adjunct"`, `ManageFacultyPage.tsx` renders:
  1. A dedicated **Adjunct Weekly Day-Spread (R6)** panel clarifying that R6 applies automatically to **all** adjunct faculty by distinct assigned courses.
  2. The **SUST Adjunct Compactness (R9)** toggle strictly scoped to traveling SUST adjuncts (single half-day grouping before/after break + max 2-slot daily gap).
- **Engine Proof:** `test_r6_applies_to_all_adjuncts_while_r9_applies_only_to_sust_adjuncts` proves both non-SUST (`is_sust_adjunct=False`) and SUST (`is_sust_adjunct=True`) adjuncts are governed by R6, while `r9_sust_compactness.sust_faculty_count` counts only SUST adjuncts.

### B. Rigid vs. Soft Eligibility & Distribution Authority (`eligibilityService.ts`, `ManageCourseEligibilityPage.tsx`, `engine/solver.py`)
- **Contradiction Diagnosed:**
  1. Resolving explicit `(teacher, course, section)` declarations from the Distribution Board as soft `'preferred'` rules allowed pending/reassigned sections to drift away from declared distribution teachers.
  2. Post-solve `solver._validate()` verified `Blocked` and `Allowed` allowlists, but did **not** independently verify `'required'` (`Must teach`) section violations.
- **Remodeling Applied (Zero Duplicate Tables):**
  1. `timetable_course_eligibility` remains the **single source of truth**; `timetable_distribution_boards` (`20261205000000_course_distribution_board_snapshots.sql`) stores only the imported distribution snapshot.
  2. `resolveDistributionPairingsToEligibility` now supports explicit `sectionRuleMode: "required" | "preferred"`, defaulting to **`"required"` (Rigid / Hard)** for sole-teacher declarations so distribution authority is enforced rigidly, while automatically assigning **`"preferred"` (Soft)** to co-taught `(course, section)` pairs (`>1` teacher on the same section) so they never trigger the single-required-teacher presolve conflict.
  3. Existing `'required'` rules are never downgraded and explicit `'Blocked'` (`is_eligible = false`) rules are never silently flipped unless the admin explicitly clicks **Unblock & Allow**.
  4. `engine/solver.py` `_validate()` now independently enforces `required` section rules (`conflict_kind = "required_section_mismatch"`), aligning pre-solve (`check_presolve_inputs`), CP-SAT solve (`solver.solve`), and post-solve validation (`_validate`) 100%.

---

## 3. Mathematical Proofs & Invariants

### Invariant 1 — Batch & Section Weekly Load Symmetry
Let $B$ be any non-service batch in a distribution workbook and $\Sigma(B)$ its set of sections (including combined sections such as `B+C`, `E+F`, `F+G`). For each section $\sigma \in \Sigma(B)$, define total required weekly sessions:
$$L(B, \sigma) = \sum_{o \in \mathcal{O}(B, \sigma)} r(o)$$
Across **both** workbooks, the intra-batch spread satisfies:
$$\max_{\sigma \in \Sigma(B)} L(B, \sigma) - \min_{\sigma \in \Sigma(B)} L(B, \sigma) = 0 \quad \forall B$$
- **Summer 25:** Batches `58`–`66` all have `spread = 0` (e.g., `58-A = 8` and `58-B+C = 8`; `62-A..I = 12`; `66-A..H = 10`).
- **Fall 2026:** Batches `5` (`M. Sc.`) and `61`–`69` all have `spread = 0` (e.g., `65-A..D = 16` and `65-E+F = 16`; `67-A..E = 18` and `67-F+G = 18`; `69-A..J = 12`).

### Invariant 2 — Room Pool & Active Room Capacity Bound (Pigeonhole Necessity & Sufficiency)
For every time slot $(d, p)$ and every disjoint room pool $P \in \{\text{theory}, \text{CSE lab}, \text{ECL lab}, \text{Physics lab}\}$, let $S_P$ be the sessions routed to pool $P$ and $R_P^{\text{open}}(d, p) = \{r \in P : \text{open}(r, d, p)\}$. The CP-SAT model enforces:
$$\sum_{s \in S_P} x_{s,d,p} \le \left|R_P^{\text{open}}(d, p)\right| \quad \forall (d, p), \forall P$$
Summing over all usable slots $(d, p)$ in the active teaching grid yields the global necessary feasibility bound:
$$|S_P| \le \sum_{(d, p) \in \mathcal{U}} \left|R_P^{\text{open}}(d, p)\right|$$
- **Fall 2026 Infeasibility Proof (Under Default 5-Day Shared Weekend):** With `default_section_weekend = [Friday, Saturday]`, all sections share $5 \times 7 = 35$ usable slots/week and `6` CSE labs provide at most $6 \times 35 = 210$ CSE lab slot-seats. Fall 2026 demands $250$ CSE lab sessions ($250 > 210$), so infeasibility is **mathematically proven** (Pigeonhole Principle). Adding `Physics Lab` (R11, moving `12` `PHY-1272` sessions out of CSE labs) and staggering weekends for 2 batches (`68`, `69`, per R1/D1) expands usable 7-day CSE lab capacity to $6 \times 48 = 288 \ge 238$, immediately making Fall 2026 feasible with **0 roomless/TBA classes** and peak concurrent usage strictly bounded (`theory: 22/22`, `cse_lab: 6/6`, `ecl_lab: 2/2`, `phy_lab: 1/1`).
- **Synthetic Capacity Proof:** Restricting `Physics Lab` to `1` open slot while demanding `2` `PHY-1272` sessions yields proven `INFEASIBLE` (`outcome == "INFEASIBLE"`, `proven_infeasible == True`, `0` emitted rows).

### Invariant 3 — Cross-Run Isolation (Zero State Leakage)
Solving `Main_Distribution_Summer25.xlsx` and `Main_Distribution_Fall 2026.xlsx` sequentially in the same Python process produces disjoint cohort sets, independent validation reports, and zero cross-run state mutation.

---

## 4. Dual-Workbook E2E Results

| Metric | `Main_Distribution_Summer25.xlsx` | `Main_Distribution_Fall 2026.xlsx` (w/ R11 Physics Lab + R1 Staggered Weekends) |
| :--- | :--- | :--- |
| Offerings / Sessions | `338` offerings / `682` sessions | `465` offerings / `932` sessions |
| Intra-Batch Section Spread | `0` across all batches (`58`–`66`) | `0` across all batches (`5`, `61`–`69`) |
| Room Pools | Theory `230`, CSE lab `99`, ECL lab `9` | Theory `321`, CSE lab `119` (`238` sess.), ECL lab `19` (`38` sess.), Physics lab `6` (`12` sess.) |
| `PHY-*` Routing | `PHY-2171` (theory) → Theory rooms | `PHY-1171` (theory) → Theory rooms; `PHY-1272` (sessional) → **12/12 in `Physics Lab` (R11)** |
| Validation (`val["ok"]`) | **`True`** | **`True`** |
| Clashes (Teacher / Cohort / Room) | **`0 / 0 / 0`** | **`0 / 0 / 0`** |
| Roomless / `TBA` Rows | **`0`** | **`0`** |
| Peak Concurrent Usage | Theory `22/22`, Lab `7/8` | Theory `22/22`, CSE Lab `6/6`, ECL Lab `2/2`, Physics Lab `1/1` |

---

## 5. Files Modified / Created & Verification Evidence

### Files Created / Modified
- `supabase/migrations/20261205000000_course_distribution_board_snapshots.sql` (created)
- `engine/solver.py` (modified: added hard `required_section_mismatch` check in `_validate()`)
- `engine/tests/test_e2e_committee_rules_and_invariants.py` (created: R6 vs R9, rigid vs soft eligibility, capacity bound proof, dual-workbook E2E)
- `apps/web/src/features/admin/pages/ManageFacultyPage.tsx` (modified: separated R6 all-adjunct notice from R9 SUST-only toggle)
- `apps/web/src/features/admin/services/eligibilityService.ts` (modified: persistent board snapshot, `hasCoTaughtSection`, rigid `required` vs soft `preferred` resolution)
- `apps/web/src/features/admin/pages/ManageCourseEligibilityPage.tsx` (modified: Distribution Board tab, strictness selector, Hard/Soft badges)
- `apps/web/src/features/routine/services/workbookCourseScanner.ts` (modified: shared distribution board row parsers)
- `apps/web/src/features/routine/services/buildEngineConfig.ts` (modified: acronym normalization)
- `apps/web/tests/unit/distributionBoardEligibility.test.tsx` (created)
- `apps/web/tests/unit/courseEligibilitySectionRules.test.tsx` (modified)

### Sequential Verification Results
- `engine/.venv/Scripts/python.exe -m pytest engine/tests/test_e2e_committee_rules_and_invariants.py -v` → **4 passed** (0 failed)
- `engine/.venv/Scripts/python.exe -m pytest engine/tests --ignore=engine/tests/test_e2e_committee_rules_and_invariants.py -q` → **327 passed, 1 skipped** (0 failed)
- `npm --prefix apps/web run typecheck` → **passed** (`tsc --noEmit`, exit code `0`)
- `npm --prefix apps/web test -- --maxWorkers=2` → **44 test files passed, 323 tests passed** (0 failed)
- `npm --prefix apps/web run build` → **passed** (`tsc -b && vite build`, exit code `0`)
- `git diff --check` → **passed** (exit code `0`)
