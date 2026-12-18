# UniVerse — Exact Inventory of All System Rules

> **Purpose:** Complete, source-verified inventory of every scheduling, validation, ingest, room, faculty, section, distribution, and database rule currently present in UniVerse — capturing its **exact current ID (or lack of ID)**, exact mechanics/thresholds, and every place it appears across `engine/`, `supabase/`, `apps/web/`, and `lib/`.
> **Status (2026-12-17):** Harmonization complete; 8 committee rules added (§0.4), then 6 more on 2026-12-18 (`SEC-09` to `SEC-11`, `FAC-12`, `RM-10`, `RM-11`) and `FAC-13` on 2026-12-19. §0 is the current state. §1–§5 are the audit baseline taken before the change and keep the old names on purpose.

---

## 0. Current State: Canonical Rule Registry

Every rule has one ID of the form `DOMAIN-NN`. The source of truth is `engine/rule_registry.py`. `engine/tools/sync_rule_registry.py` writes the two mirrors, `test/fixtures/scheduling_rule_registry_v1.json` and `apps/web/src/core/rules/ruleRegistry.generated.ts`; run it after every registry edit. `engine/tests/test_rule_registry_parity.py` and `apps/web/tests/unit/ruleRegistryParity.test.ts` fail when a mirror, an emitted conflict code, a preflight check or a validation counter is out of step.

### 0.1 Canonical ↔ Legacy Crosswalk

| Canonical | Title | Domain | Legacy | Enforcement | Validation keys |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `CAL-01` | Daily Period Grid | Calendar, Time Grid & Breaks | `R15` | hard | `invalid_time_slots`, `invalid_days` |
| `CAL-02` | Midday Break Detection | Calendar, Time Grid & Breaks | `R15` | hard | — |
| `CAL-03` | Friday Jummah & Blocked Periods | Calendar, Time Grid & Breaks | `R15` | hard | `blocked_period_violations` |
| `CAL-04` | Friday Load Minimization | Calendar, Time Grid & Breaks | — | soft | — |
| `CAL-05` | Daytime First, Online Last Resort | Calendar, Time Grid & Breaks | — | hybrid | `online_session_violations` |
| `CAL-06` | Late-Slot Avoidance | Calendar, Time Grid & Breaks | — | soft | — |
| `CAL-07` | Friday Class Arrangement | Calendar, Time Grid & Breaks | — | hard | `friday_layout_violations` |
| `SEC-01` | Consecutive Two-Day Section Weekend | Section & Cohort Schedules | `R1` · `D1` | hybrid | `r1_section_weekend_violations` |
| `SEC-02` | Batch Off-Day Fairness | Section & Cohort Schedules | `R2` · `D1` | hard | `r2_batch_fairness_violations` |
| `SEC-03` | Section Gap Limit | Section & Cohort Schedules | `R3` | hybrid | `r3_section_gap_violations` |
| `SEC-04` | Section Daily Class Load | Section & Cohort Schedules | `SECTION_DAILY_CAP` | hybrid | `section_daily_cap_violations`, `section_min_daily_violations`, `section_daily_span_violations` |
| `SEC-05` | Cohort Day Compactness | Section & Cohort Schedules | — | soft | — |
| `SEC-06` | Classes for Other Departments | Section & Cohort Schedules | — | hard | `other_department_room_violations` |
| `SEC-07` | Weekly Class Days by Calendar | Section & Cohort Schedules | — | hybrid | `section_weekly_day_violations` |
| `SEC-08` | Section Days to Avoid | Section & Cohort Schedules | — | soft | — |
| `SEC-09` | Two-Class Days | Section & Cohort Schedules | — | hard | `section_closing_pair_violations` |
| `SEC-10` | Required Section Days Off | Section & Cohort Schedules | — | hard | `section_required_day_off_violations` |
| `SEC-11` | Total Gaps in a Section's Day | Section & Cohort Schedules | — | hard | `section_total_gap_violations` |
| `FAC-01` | Faculty Booked & External Slots | Faculty Availability & Workload | `R4` | hard | `r4_external_block_violations` |
| `FAC-02` | Guest & External Faculty Availability | Faculty Availability & Workload | `R5` | hard | `r5_guest_availability_violations` |
| `FAC-03` | Adjunct Teaching-Day Limits | Faculty Availability & Workload | `R6` · `D4` | hybrid | `r6_adjunct_band_violations` |
| `FAC-04` | Permanent Faculty Off-Days | Faculty Availability & Workload | `R7` · `D3` | hybrid | `r7_permanent_offday_violations`, `dayoff_violations` |
| `FAC-05` | Faculty Preferred & Avoided Slots | Faculty Availability & Workload | `R8` | hybrid | `r8_strict_window_violations`, `preferred_slot_violations` |
| `FAC-06` | SUST Adjunct Compactness | Faculty Availability & Workload | `R9` | hybrid | `r9_sust_gap_violations` |
| `FAC-07` | Faculty Daily Class Load | Faculty Availability & Workload | `FACULTY_DAILY_CAP` | hybrid | `faculty_daily_cap_violations` |
| `FAC-08` | Contractual Faculty Mode | Faculty Availability & Workload | — | hard | — |
| `FAC-09` | Weekly Days Off for Every Teacher | Faculty Availability & Workload | — | hybrid | `faculty_weekly_days_off_violations` |
| `FAC-10` | Adjunct Compact Days | Faculty Availability & Workload | — | hybrid | `adjunct_compactness_violations` |
| `FAC-11` | Teachers to Be Appointed | Faculty Availability & Workload | — | hard | — |
| `FAC-12` | Adjunct Days Off Together | Faculty Availability & Workload | — | soft | — |
| `FAC-13` | Full-Time Days Off in a Row | Faculty Availability & Workload | — | hard | `faculty_consecutive_days_off_violations` |
| `CRS-01` | Sessional Weekly Classes & 2+1 Pattern | Courses, Credits & Assignments | `R12` · `D5` | hybrid | `r12_sessional_pattern_violations` |
| `CRS-02` | Theory Credit Pattern & Low-Credit Blocks | Courses, Credits & Assignments | `R13` · `D2` | hard | `r13_low_credit_theory_violations` |
| `CRS-03` | One Class of a Course per Day | Courses, Credits & Assignments | — | hybrid | `same_day_sessions` |
| `CRS-04` | Lab Next to Its Theory Class | Courses, Credits & Assignments | — | hybrid | `lab_theory_violations` |
| `CRS-05` | Course Assignments | Courses, Credits & Assignments | `COURSE_ELIGIBILITY` | hard | — |
| `CRS-06` | Sections Without a Teacher | Courses, Credits & Assignments | — | hybrid | `unresolved_teachers` |
| `CRS-07` | Labs of a Double-Class Theory | Courses, Credits & Assignments | — | hard | `double_theory_lab_violations` |
| `CRS-08` | Classes per Week by Course | Courses, Credits & Assignments | — | hard | — |
| `RM-01` | Room Pools & Room Identity | Rooms, Lab Pools & Capacity | `R14` | hard | `unknown_rooms` |
| `RM-02` | Course-to-Room Pool Matching | Rooms, Lab Pools & Capacity | — | hard | `lab_room_violations` |
| `RM-03` | Shared ECL Lab Windows | Rooms, Lab Pools & Capacity | `R10` | hard | `r10_ecl_window_violations` |
| `RM-04` | Physics Lab Exclusivity & Windows | Rooms, Lab Pools & Capacity | `R11` | hard | `r11_physics_lab_violations` |
| `RM-05` | Room Availability & Booked Windows | Rooms, Lab Pools & Capacity | `R14` | hard | `r14_room_window_violations`, `unplaced_rooms`, `unavailable_room_assignments` |
| `RM-06` | CSE Lab Theory Overflow | Rooms, Lab Pools & Capacity | — | hybrid | — |
| `RM-07` | Tri-Semester Room Isolation | Rooms, Lab Pools & Capacity | — | hard | `tri_semester_room_pool_violations` |
| `RM-08` | Room Capacity & Joint-Section Gallery Priority | Rooms, Lab Pools & Capacity | — | hybrid | `room_capacity_violations` |
| `RM-09` | Fixed Course Rooms | Rooms, Lab Pools & Capacity | — | hard | `fixed_room_violations` |
| `RM-10` | Rooms Closed to a Batch | Rooms, Lab Pools & Capacity | — | hard | `batch_room_violations` |
| `RM-11` | Rooms Requested by a Teacher | Rooms, Lab Pools & Capacity | — | hard | `teacher_room_violations` |
| `ING-01` | Distribution Source Integrity | Distribution & Workbook Ingestion | `CD1` | ingest | — |
| `ING-02` | Offering Consolidation & Co-Teachers | Distribution & Workbook Ingestion | — | ingest | `teacher_assignment_mismatches` |
| `ING-03` | Hidden, Red & Struck-Out Row Exclusion | Distribution & Workbook Ingestion | — | ingest | — |
| `ING-04` | Project & Thesis Exclusion | Distribution & Workbook Ingestion | — | ingest | — |
| `ING-05` | Rendered Workbook Validation | Distribution & Workbook Ingestion | — | ingest | — |
| `ING-06` | Upload & Request Safety Limits | Distribution & Workbook Ingestion | — | gate | — |
| `GOV-01` | Complete & Clash-Free Placement | Core Integrity, Diagnostics & Publication | — | hard | `missing_courses`, `under_scheduled`, `over_scheduled`, `unexpected_courses`, `teacher_clashes`, `cohort_clashes`, `room_clashes` |
| `GOV-02` | No Silent Relaxation & Clear Solver Outcomes | Core Integrity, Diagnostics & Publication | `D6` · `R16` | gate | — |
| `GOV-03` | Pre-Publish Validation Gate | Core Integrity, Diagnostics & Publication | — | gate | `policy_violation_count` |
| `GOV-04` | Archived Publication & Version Control | Core Integrity, Diagnostics & Publication | — | gate | — |
| `GOV-05` | Scheduling Health Score | Core Integrity, Diagnostics & Publication | — | soft | — |

`D1` covers `SEC-01` and `SEC-02`, `R14` covers `RM-01` and `RM-05`, and `R15` covers `CAL-01` to `CAL-03`. A lookup by legacy ID alone returns `SEC-01`, `RM-05` and `CAL-01`.

### 0.2 What Stayed the Same During Harmonization

- All violation keys, database columns, enum values and solver arithmetic.
- `rule` on a conflict keeps its old value (`R7`, `FACULTY_DAILY_CAP`). `rule_id`, `legacy_rule` and `legacy_ids` sit beside it.
- No SQL migration was needed. Rule IDs are not stored in any column or constraint, and no migration raises a user-facing message that names an old rule code. `db_targets` in the registry records the columns each rule reads.

### 0.3 Known Remaining Gaps

- `timetable_settings.weights.spread` ("Balanced Daily Load") is saved but the solver does not read it. The control says so and carries no rule badge. `service_scope` is not read either, so its control ("External Service Course Handling") was removed from Settings; the column stays.
- Flutter mobile does not receive the configured Jummah period, so it recognises the break from the usual prayer window and shows only the real gap between classes.
- Student counts are blank, so the Ready check says that seats are not checked. Until a count is entered, joint theory classes use the gallery and single sections use normal classrooms (`RM-08`).

### 0.4 Rules Added for the Routine Committee

| Rule | Set in | Stored in |
| :--- | :--- | :--- |
| `CAL-07` Friday Class Arrangement | Committee Rules | `policy_payload` |
| `SEC-07` Weekly Class Days by Calendar | Committee Rules; calendar per batch in Batches | `policy_payload`, `section_policies.calendar_system` |
| `SEC-08` Section Days to Avoid | Batches | `section_policies.avoid_days`, `avoid_day_rank` |
| `SEC-10` Required Section Days Off | Batches | `section_policies.required_off_days` |
| `SEC-11` Total Gaps a Day | Committee Rules | `policy_payload.section_max_total_gaps` |
| `FAC-12` Adjunct Days Off Together | Committee Rules | `policy_payload.adjunct_prefer_consecutive_off_days` |
| `FAC-13` Full-Time Days Off in a Row | Committee Rules; chosen days in Faculty | `policy_payload.faculty_consecutive_off_days`, `timetable_faculty.off_days` |
| `RM-10` Rooms Closed to a Batch | Rooms | `timetable_rooms.excluded_batches_theory`, `excluded_batches_lab` |
| `RM-11` Rooms Requested by a Teacher | Faculty | `timetable_faculty.required_rooms_theory`, `required_rooms_lab` |
| `FAC-09` Weekly Days Off for Every Teacher | Committee Rules | `policy_payload` |
| `FAC-10` Adjunct Compact Days | Committee Rules | `policy_payload` |
| `CRS-07` Labs of a Double-Class Theory | Committee Rules; one course in Courses | `policy_payload`, `catalog_courses.lab_layout` |
| `CRS-08` Classes per Week by Course | Courses | `catalog_courses.default_weekly_sessions` |
| `RM-09` Fixed Course Rooms | Courses | `catalog_courses.fixed_rooms` |

`CAL-05`, `SEC-04`, `FAC-03`, `FAC-05`, `FAC-07`, `CRS-01` and `CRS-05` kept their IDs and gained settings. No rule holds a semester value in code: this semester's values are in `supabase/seed/private/clean_start_spring_2027_part_*.sql` (kept out of Git). The columns come from migration `20261217000000_routine_committee_rules.sql`.

---

## 1. Current Naming Systems Coexisting in the System

Right now, rules across UniVerse fall into **five separate, overlapping naming buckets**:

| Bucket | Current IDs / Tags | Where Used | Why It Feels Inconsistent Today |
| :--- | :--- | :--- | :--- |
| **1. Committee Requirements** | `R1`–`R16` | Engine (`preflight.py`, `policy_constraints.py`), React Web (`TimetableSettingsPage`, `ManageFacultyPage`, `ManageRoomsPage`, `StagedCoursesReferencePage`, `StagedBatchesReferencePage`, `GenerateRoutineTab`, `SolverDiagnosticsPanel`, `validationGate.ts`), Flutter (`profile_screen.dart`), Docs (`16-committee-traceability`) | `R16` is advertised in `R1–R16` copy (`SchedulingWorkbenchHeader`), yet omitted from `TimetableSettingsPage`'s `R1–R15` ledger and never emitted by the engine. `PolicyStudioStage` (Live) strips all `R*` codes from UI labels while other admin pages show them inline. |
| **2. Committee Clarification Decisions** | `D1`–`D6` | Docs (`18-committee-decisions`), selective UI leak (`D3` in `ManageFacultyPage`/`facultyService`, `D5` in `SolverDiagnosticsPanel`), Engine (`D6` emitted in `diagnose_infeasibility`), preview fixtures (`D1`, `D2`, `D4`) | `D1`–`D5` are refinements of `R1/R2`, `R13`, `R7`, `R6`, `R12`, not separate rules — yet `D3` and `D5` appear in live UI badges while `D1`, `D2`, `D4`, and `D6` do not. |
| **3. Distribution Capability Tag** | `CD1` | Docs (`18-committee-decisions`), Engine `preflight.py` (`cd1-pending-teachers`, `cd1-uncached-formulas`, `cd1-distribution-complete`) | Never appears anywhere in `apps/web/src/` or `lib/` UI copy, even though `PreflightReadinessStage` renders raw `CD1` badges when returned by FastAPI. |
| **4. Engine-Specific ALL-CAPS Rule Codes** | `COURSE_ELIGIBILITY`, `FACULTY_DAILY_CAP`, `SECTION_DAILY_CAP` | Emitted as `conflict.rule` by `engine/policy_constraints.py` and rendered directly by `SolverDiagnosticsPanel.tsx` | Added later as ALL-CAPS strings instead of `R*` IDs; `TimetableSettingsPage` bundles `max 5 classes/day` under `R6`, while `validationGate.ts` leaves `faculty_daily_cap_violations` unnumbered and omits `section_daily_cap_violations`. |
| **5. Completely Unnumbered / Implicit Rules** | *(No ID — plain text or internal keys only)* | `engine/solver.py`, `room_policy.py`, `ingest.py`, `parse_rendered.py`, `security_guards.py`, `supabase/migrations/`, `apps/web/`, `lib/` | **25+ real enforced rules** have no rule ID at all (e.g., Friday Jummah dynamic period, Friday Load Minimization, CSE Lab Theory Overflow, Tri-Semester Room Isolation, Section Hard Min-2 / 2–5 / 6 Cap, Faculty 0–4 / 5 Cap, 100% Daytime Exhaustion & Online P8 Minimization, Non-Numeric/Retake Cohorts, Red-Row & Project Exclusion, 5-Pool Rooms, Contractual Faculty, Lab-Theory Sibling Adjacency, Same-Day Ban, 20 Core Validation Counters, Scheduling Health deductions, DB/OOXML invariants). |

---

## 2. Bucket 1 & 2 — Committee Rules (`R1`–`R16`) & Clarification Decisions (`D1`–`D6`)

### Complete Exact Form Table

| Current ID | Paired Decision | Exact Rule Behavior (Verified in Code) | Hard / Soft | Engine Enforcement (`engine/`) | UI Exposure (`apps/web/` & `lib/`) |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **`R1`** | `D1` | **Consecutive 2-Day Section Weekends:** Every active non-service atomic section (7-day grid) gets 2 consecutive class-free days. Supports explicit per-section `weekend_override_days` (validated via DB `is_valid_consecutive_weekend`); defaults softly (`weight = 2`) to `default_section_weekend` (`Fri–Sat`). | Hard pair + Soft default | `policy_constraints.py` (`wk_vars`, `r1_section_weekend_violations`), `preflight.py` (`r1-section-weekends`) | `StagedBatchesReferencePage` (`R1 Weekend`, `Override Committee Weekend (R1)`), `TimetableSettingsPage` ledger, `validationGate.ts`, Flutter `profile_screen.dart` (`R1/R2`) |
| **`R2`** | `D1` | **Batch Off-Day Fairness:** Across all active non-service atomic sections of the same batch (7-day grid), `max(off_days) - min(off_days) <= batch_max_off_day_spread` (default `1`, allowed `0..3`). Preserved during online pull-in. | Hard | `policy_constraints.py` (`r2_batch_fairness_violations`), `solver.py` (pull-in) | `TimetableSettingsPage` ledger, `validationGate.ts`, `PolicyStudioStage` (no `R2` label in Live; DOM `id="live-r2-spread"`), Flutter `profile_screen.dart` (`R1/R2`) |
| **`R3`** | — | **Section Internal Gap Integrity:** Universal (runs even without `CommitteePolicySnapshot`) on full chronological `day_grid_pidx` (blocked/Jummah slots count as empty). Hard-forbids `max_section_internal_gap + 1` consecutive empty slots between classes (`<= 2` max; `1` default in `CommitteePolicySnapshot`, `2` in legacy baseline). Soft penalties: `35` (1-slot open hole), `10` (1-slot blocked hole), `70` (2-slot hole). | Hard cap + Soft hole penalty | `policy_constraints.py` (`r3_section_gap_violations`, `soft_metrics.r3_single_slot_holes`), `solver.py` (pull-in) | `TimetableSettingsPage` ledger, `SolverDiagnosticsPanel` (`R3 Single-Slot Gaps`), `validationGate.ts`, `PolicyStudioStage` (no `R3` label in Live; `id="live-r3-gap"`), `dashboardMetrics.ts` (flags `>2` gap) |
| **`R4`** | — | **Faculty External / Booked Blocked Slots:** Hard slot exclusion for ALL faculty categories whenever `external_blocked_slots` overlaps `(day, period)` (by `period_idx` or clock overlap). Hybrid R7 also penalizes choosing an `ext_days` day as auto-resolved off-day (`weight = 6`). | Hard | `policy_constraints.py` (`r4_external_block_violations`), `preflight.py` (`r4-external-overlap` warning) | `ManageFacultyPage` (`Booked / Busy Slots (R4 Hard Exclusion)`), `TimetableSettingsPage` ledger, `validationGate.ts` |
| **`R5`** | — | **Guest / External Faculty Availability Whitelist & Pending Mode:** `guest` faculty with non-empty `available_slots` are hard-restricted to those windows. When empty, governed by `pending_availability_mode` (`inherit` → global `guest_pending_availability_mode`): `strict_whitelist` (default) = 0 slots / presolve blocker; `open_until_declared` = unrestricted + preflight warning. Non-empty `available_slots` on any other faculty category is also hard-enforced. | Hard (mode-dependent when empty) | `policy_constraints.py` (`guest_missing_availability`, `r5_guest_availability_violations`), `preflight.py` (`r5-guest-availability`) | `ManageFacultyPage` (`Guest Declared Available Slots (R5)`, `Strict Whitelist Only (R5)`), `TimetableSettingsPage` (`Pending External / Guest Faculty Availability (R5)`), `GenerateRoutineTab` (`Pending Guest Faculty (R5)`), `ImportMissingFacultyModal`, `validationGate.ts` |
| **`R6`** | `D4` | **Adjunct Distinct-Course Workload Day Bands:** Counts distinct assigned course codes per `adjunct` (across all sections & dynamic assignments): `2` courses → `1..2` days; `3` → `3..4` days; `4+` → `4..5` days. Soft penalty `40 * (under + over)` by default; hard when `strict_adjunct_day_bands=True`. Presolve blocker `adjunct_no_teachable_days` if all academic days are marked off. | Soft (Hard if `strict_adjunct_day_bands`) | `policy_constraints.py` (`r6_adjunct_band_violations`, `adjunct_no_teachable_days`, `soft_metrics.r6_adjunct_workload`), `preflight.py` (`r6-r9-adjunct-bands`) | `ManageFacultyPage` (`Adjunct Weekly Day-Spread (R6)`), `SolverDiagnosticsPanel` (`R6 Adjunct Distinct-Course Workload Span`), `TimetableSettingsPage` ledger *(also bundles `max 5 classes/day` here)*, `validationGate.ts`, Flutter `profile_screen.dart` (`R6 / R7`) |
| **`R7`** | `D3` | **Permanent Faculty Off-Days & Hybrid Auto-Resolution:** Permanent faculty require `2` off-days, or `3` ONLY when `allow_three_off_days=True` (`D3`). Remaining days are attendance days (0 teaching classes allowed). **Hybrid R7 (`auto_resolve_undeclared_off_days=True` default):** When 0 or 1 off-days are declared (and `len(days) >= 5`), CP-SAT selects 2 off-days containing declared days (soft tie-breaks: `12` pref day, `6` external-blocked day, `1` non-Fri/Sat). When disabled, `<2` is a blocker. Emits provenance (`declared`, `partial_hybrid`, `solver_resolved`). | Hard + Soft Hybrid tie-break | `policy_constraints.py` (`permanent_invalid_off_days`, `contractual_no_teachable_days`, `r7_permanent_offday_violations`, `resolved_faculty_off_days`), `preflight.py` (`r7-permanent-offdays`) | `ManageFacultyPage` (`Weekly Off-Days (R7)`, `Authorize 3 Weekly Off-Days (R7 / D3)`), `AdminDashboardPage` (`R7 off-day advisory`), `SolverDiagnosticsPanel` (`Hybrid R7/R6`), `TimetableSettingsPage` ledger, `validationGate.ts`, Public `/` (`R7 Enforced`), Flutter `profile_screen.dart` (`R6 / R7`) |
| **`R8`** | — | **Faculty Preferred & Avoided Slots (Soft vs. Strict):** `preferred_slots_mode == 'strict'` + non-empty `preferred_slots` → hard whitelist (`r8_strict_window_violations`). `preferred_slots_mode == 'soft'` → tiered soft penalty (`faculty_preference_weight` default `85` policy / `20` baseline; priority > 1 adds scaled penalty). `avoided_slots` → soft penalty (`pref_weight_base`) per hit. | Soft (`soft` & `avoided_slots`) / Hard (`strict`) | `policy_constraints.py` (`r8_strict_window_violations`, `soft_metrics.r8_faculty_preferences`), `preflight.py` (`r8-strict-preferred-empty`) | `ManageFacultyPage` (`Preferred Teaching Slots — R8`, `Soft Preference (R8)`, `Avoided Slots — Negative R8 Preference`; *Strict option drops `R8` label*), `SolverDiagnosticsPanel` (`R8 Faculty Preferences`), `TimetableSettingsPage` ledger, `validationGate.ts`, Flutter `profile_screen.dart` (`R8 · PREFERRED TEACHING DAYS`, `TeacherR8PreferenceService`) |
| **`R9`** | — | **SUST Adjunct Compactness:** For `is_sust_adjunct=True`: hard max internal gap `<= sust_adjunct_max_gap` (default `2`, range `0..4`) on `day_grid_pidx`; soft penalty `25` per day splitting across pre-break and post-break halves when `sust_adjunct_single_half_day=True`. | Hard gap + Soft half-day | `policy_constraints.py` (`r9_sust_gap_violations`, `soft_metrics.r9_sust_compactness`), `solver.py` (pull-in) | `ManageFacultyPage` (`SUST Adjunct Compactness (R9)`), `SolverDiagnosticsPanel` (`R9 SUST Break Splits`), `TimetableSettingsPage` ledger, `validationGate.ts`, `PolicyStudioStage` (no `R9` label in Live; `id="live-r9-max-gap"`) |
| **`R10`** | — | **Shared ECL Laboratory Windows & Exclusivity:** EEE lab offerings (`classify_lab_kind == 'ecl'`) must use `ecl_lab` rooms. Active `ecl_lab` rooms require non-empty `available_slots` (empty = 0 open slots, blocker). Per-slot cap `sum(eee_terms) <= open_ecl`. | Hard | `room_policy.py`, `policy_constraints.py` (`ecl_lab_no_room`, `ecl_lab_missing_windows`, `ecl_lab_capacity_deficit`, `r10_ecl_window_violations`), `preflight.py` (`r10-ecl-windows`) | `ManageRoomsPage` (`Room Pool Role (R10 / R11 / R14)`, `ECL Lab (EEE-Shared · R10)`, `ECL Lab Approved EEE Windows (R10)`), `TimetableSettingsPage` ledger, `validationGate.ts` |
| **`R11`** | — | **Physics Laboratory Exclusivity & Windows:** Physics lab courses (`is_physics_lab`, `physics_lab_course_codes`, `PHY*` lab) must use `physics_lab` rooms within declared `available_slots` (empty = 0 open slots, blocker). Per-slot cap `sum(phy_terms) <= open_phy`. | Hard | `room_policy.py`, `policy_constraints.py` (`physics_lab_no_room`, `physics_lab_missing_windows`, `physics_lab_capacity_deficit`, `r11_physics_lab_violations`), `preflight.py` (`r11-physics-lab*`) | `StagedCoursesReferencePage` (`Physics Lab Course (R11)`, `R11 Physics Lab Bound`), `ManageRoomsPage` (`Physics Lab (R11)`, `Physics Lab Approved Windows (R11)`), `TimetableSettingsPage` ledger, `validationGate.ts` |
| **`R12`** | `D5` | **Sessional Credit-to-Session Counts & 2-Cr 2+1 Pattern + Break-Crossing Gate:** Lab weekly sessions: `1.0cr -> 1`, `1.5cr -> 2`, `2.0cr -> 3`. For 2.0cr labs (`>=3` sessions): at most 1 consecutive 2-slot pair in a shared lab room (`sum(day_terms) <= 1 + sum(day_pair_vars)`), softly rewarded (`30 * (1 - paired)`). Break-crossing pairs permitted **only** if `allow_sessional_across_break=True` (`D5`, default `False`). | Hard counts + Hard `D5` gate + Soft 2+1 pair | `policy_constraints.py` (`r12_credit_count_override`, `r12_sessional_pattern_violations`, `soft_metrics.r12_sessional_pairs`), `preflight.py` (`r12-d5-break-crossing`) | `StagedCoursesReferencePage` (`Credits (R12/R13)`), `SolverDiagnosticsPanel` (`R12 Sessional Lab Pairs` + `D5 Break On/Off`), `TimetableSettingsPage` ledger *(copy bug: still says `1–1.5 Cr = 2/wk`)*, `validationGate.ts`, `PolicyStudioStage` (Live badge says `Break Rule`, no `R12`/`D5`) |
| **`R13`** | `D2` | **Low-Credit CSE Theory Pattern, ML Exception & 3-Cr Spread:** Resolution priority: (1) per-course `theory_slot_mode` (`consecutive_pair` / `single_slot`) or `[r13:...]` in `notes`; (2) `consecutive_theory_course_codes`; (3) automatic **2.0cr Machine Learning (`ML`) title exception** → `consecutive_pair` unless overridden; (4) global `low_credit_cse_theory_consecutive` (default `True`) for CSE 1.0/1.5/2.0cr non-service theory → 2 consecutive non-break same-day slots in 1 common theory room; else 2.0cr single-slot mode = `1` class/wk. `3.0cr` theory → `2` classes/wk; `three_credit_theory_spread=True` hard-forbids same-day doubling for CSE 3.0cr theory. | Hard | `room_policy.py`, `policy_constraints.py` (`r13_credit_count_override`, `r13_no_consecutive_slot_pair`, `r13_low_credit_theory_violations`), `preflight.py` (`r12-r13-credit-sessions`) | `TimetableSettingsPage` (`2-Credit CSE Theory Slot Mode (R13)` + ledger), `GenerateRoutineTab` (`2-Credit CSE Theory (R13)`), `StagedCoursesReferencePage` (`Theory Consecutive-Slot Pattern (R13)`), `validationGate.ts` |
| **`R14`** | — | **Dynamic Classroom & 5-Pool Resource Availability:** Requires non-empty active rooms & faculty; keeps non-digit room names (e.g. `"Seminar Hall"`); enforces `active_room_pool`, room `unavailable_days`, `booked_slots`, `available_slots`, and per-slot capacities across all 5 pools (`general`, `gallery`, `cse_lab`, `ecl_lab`, `physics_lab`). | Hard | `policy_constraints.py` (`r14_room_window_violations`, `cse_lab/gallery/theory_room_capacity_deficit`, `room_allocation_failed`), `preflight.py` (`r14-baseline-pools`, `r14-nondigit-rooms`) | `ManageRoomsPage` (`Room Pool Role (R10 / R11 / R14)`), `TimetableSettingsPage` ledger, `validationGate.ts` |
| **`R15`** | — | **Flexible Daily Period Grid (6 vs. 7 Slots), Dynamic Break & Friday Jummah Guard:** Validates non-overlapping forward clocks; honors `daily_slot_count` (`6` or `7`); detects midday break as largest gap `>= 15 min` (or explicit `break_after_period`); blocks `friday_jummah_period` (`1..12`, superseding `friday_no_p4`). | Hard | `policy_constraints.py` (`build_grid_topology`, `no_usable_periods`), `preflight.py` (`r15-period-grid`, `r15-friday-jummah` warning) | `TimetableSettingsPage` (`R15 Regular Daily On-Campus Period Clock` + ledger), `PolicyStudioStage` (no visible `R15` label in Live; `data-testid="r15-*"`) |
| **`R16`** | `D6` | **UI-Level Configurability & No Silent Relaxation:** All rules & `CD1` distribution configurable via UI; solver never silently weakens hard rules and emits structured `D6` outcomes (`OPTIMAL`, `FEASIBLE`, `INFEASIBLE`, `TIME_LIMIT_EXHAUSTED`, `UNKNOWN`, `INPUT_ERROR`, `proven`, `conflicts[]`). | Governance / Contract | `policy_constraints.py` emits `rule="D6"` (`solver_time_limit_exhausted`, `interacting_constraints_conflict`); **never emits `R16`** | `SchedulingWorkbenchHeader` & `capabilityRegistry` (`R1–R16` range copy only); omitted from `TimetableSettingsPage` ledger (`R1–R15`) and `validationGate.ts`; `D6` only in code comments |

---

## 3. Bucket 3 & 4 — Non-`R#` Tagged Rules (`CD1` + Engine ALL-CAPS Codes)

| Exact Current Tag | Type | Exact Behavior in Code | Engine / DB Source | UI Exposure |
| :--- | :--- | :--- | :--- | :--- |
| **`CD1`** | Preflight / Distribution Contract | **Course Distribution Source Integrity:** Original `.xlsx` immutable + SHA-256 verified; cell corrections restricted to rows `>= 6`, cols `A..L`, optimistic concurrency (`40001`), artifact invalidation on edit; flags pending/blank teachers (`cd1-pending-teachers`) and uncached formulas in cols `J`/`L` (`cd1-uncached-formulas`). | `engine/distribution.py`, `engine/preflight.py` (`cd1-*`), `20261106130000` SQL | **0 occurrences** in `apps/web/src/` or `lib/` copy (only rendered dynamically when `PreflightReadinessStage` prints raw `{item.rule_id}`) |
| **`COURSE_ELIGIBILITY`** *(retired)* | Legacy id of `CRS-05` | **Course Assignments:** the saved distribution decides who teaches which course in which section. The separate list of allowed, blocked and required teachers is no longer read, written or sent to the engine; its old table stays as history. | `timetable_distribution_boards.rows`, `engine/ingest.py` | `ManageCourseAssignmentsPage`; read-only on `ManageFacultyPage` |
| **`FACULTY_DAILY_CAP`** | Hard Cap + Soft Target | **Faculty Daily Load Bounds (`0–4` Target, `5` Hard Cap):** Hard cap `<= max_faculty_classes_per_day` (default `5`); soft penalty `150` per class above `faculty_target_max_classes_per_day` (default `4`); 0-class days always permitted. | `engine/policy_constraints.py` (`faculty_daily_cap_exceeded`, `faculty_daily_cap_violations`, `soft_metrics.max_faculty_daily_classes`) | `SolverDiagnosticsPanel` (`Faculty Daily Load (0–4 normal)`), `validationGate.ts` (`Faculty Daily Cap (>5 Classes/Day) Violations`), `dashboardMetrics.ts` (`faculty >5/day`, `Faculty worst-case load`); *conflictingly bundled under `R6` in `TimetableSettingsPage` ledger* |
| **`SECTION_DAILY_CAP`** | Hard Cap + Hard Min-2 + Soft Target & Span | **Section Daily Load Bounds (Hard Min-2, `2–5` Target, `6` Hard Cap & Edge Anchoring):** Hard cap `<= 6` (`section_hard_max_classes_per_day`); hard min `>= 2` on active daytime days via CP-SAT domain `{0, min..cap}` whenever mathematically reachable (else soft shortfall `250` / fallback `12`); soft 6th-class penalty `5000`; hard daily span `<= 6`, soft span-over-5 penalty `1500`; soft edge-anchoring penalty `20` (prefer starting P1 or ending last period). | `engine/policy_constraints.py` (`section_daily_cap_exceeded`, `section_daily_cap_violations`, `section_min_daily_violations`, `section_daily_span_violations`, `soft_metrics.section_daily_classes`) | `SolverDiagnosticsPanel` (`Section Daily Load (2–5 target)`), `dashboardMetrics.ts` (`section >6/day`, `Section worst-case load`, `Single-class section days`); *missing from `validationGate.ts` `POLICY_VIOLATION_LABELS`* |

---

## 4. Bucket 5 — Implemented Rules That Currently Have NO Rule ID

### 4.1 Core Scheduling & Optimization Rules (`engine/solver.py`, `policy_constraints.py`)
1. **Exactly-One Session Placement (Hard):** Every required weekly session placed in exactly one valid `(day, period)`.
2. **Zero Teacher / Atomic Section / Room Clashes (Hard):** At most 1 class per `(teacher, day, period)` (all co-teachers held free simultaneously), per `(atomic_section, day, period)` (splitting `B+C` into `B` and `C`), and per `(canonical_room, day, period)`.
3. **Same-Offering Same-Day Ban & Symmetry Breaking (Hard / Configurable):** Offerings meet at most once per day unless exempted (`allow_same_day_sessions`, `same_day_exempt_courses`, `R12`, `R13`; never exempted for CSE 3cr when `three_credit_theory_spread=True`). Exempted repeats incur `different_days` soft penalty (default `8`). Occurrence indices ordered strictly `rank[a] < rank[b]`.
4. **Lab–Theory Even-Digit Sibling Adjacency (Hard / Soft / Off):** Lab ending in even digit `d` pairs with sibling theory `d-1` (`CSE-1102 <-> CSE-1101`) in the same cohort (skipped if theory is an R13 block). `lab_adjacency` defaults to `"hard"` (same day, non-break adjacent); `"soft"` penalizes `10`; `"off"` disables.
5. **Friday Load Minimization (Soft):** Every Friday session incurs `friday_penalty_weight` / `friday_load_penalty_weight` (default `45`, range `0..500`, `0` disables) without breaking feasibility.
6. **100% Daytime Exhaustion & Last-Resort Online Slot Minimization (Hard Labs + Adaptive 2-Phase + Post-Solve Pull-In):**
   - Labs are hard-excluded from `online_periods`.
   - Dominant weight `max(100_000, w["online_slot"])` + exact Pigeonhole lower bound `sum(online_vars) >= lb_online`.
   - Phase 1 pure-hard solve minimizes online count → Phase 2 warm-started soft quality polish locks `sum(online_vars) <= min_online`.
   - Post-solve deterministic 0-hop & 1-hop augmenting-path pull-in (`_pull_online_sessions_into_free_daytime_rooms`) pulls online classes into any free daytime room while preserving every hard constraint.
7. **Cohort Compactness & Late-Slot Avoidance (Soft):** `compactness` (default `3`) per active cohort-day; `late_slot` (default `1`) per session in the final period.
8. **Dynamic Teacher Selection for Pending Offerings (Hard + Soft):** Pending-teacher (`TBA`/blank) offerings with a course allowlist get 1 CP-SAT-chosen teacher shared across all occurrences, respecting all faculty constraints.

### 4.2 Room Pool, Overflow & Isolation Rules (`engine/room_policy.py`, `solver.py`)
9. **Unified 5-Pool Room Classification & Alias Integrity (Hard):** Rooms classify into `general`, `gallery`, `cse_lab`, `ecl_lab`, `physics_lab` (+ `other`). Canonical alias resolver (`room_key`) rejects cyclic aliases and conflicting `is_lab`/`capacity` aliases.
10. **Dynamic 3-Tier Course Room-Pool Classification:** Tier 1 explicit override (`course_room_overrides` / `catalog_courses` / `[pool:...]` in `notes` / `class_type` / `is_physics_lab`) > Tier 2 lab-kind routing (`physics` / `ecl` / `cse`) > Tier 3 ingest heuristic (`_infer_is_lab`: lab keywords vs. project exclusion vs. even trailing digit + `credit <= 2.0`).
11. **CSE Lab Theory Overflow (`allow_theory_in_cse_labs`, default `False`):** Only CSE theory without non-theory pool overrides fitting room headcount may overflow into free CSE labs; Hall's-style CP-SAT bounds guarantee strict sessional priority + soft spillover penalty (`12`).
12. **Tri-Semester Room Isolation (`calendar_pool = 'tri_semester'`):** Sections with `section_policies.calendar_system = 'trimester'` are hard-bound to `tri_semester` rooms when configured (`tri_semester_room_pool_violations`); bi-semester sections prefer non-trimester rooms first across 5-pass Phase 2 allocation.
13. **Room Headcount Capacity & Joint-Section Gallery Priority (Hard Capacity + Soft Priority):** `students <= room.capacity` enforced in Phase 1 & Phase 2 (best-fit ascending capacity); joint sections (`+`) prefer `gallery` before `general`, single sections prefer `general` before `gallery`.
14. **Classes for Other Departments (`SEC-06`, `schedule_external_cohorts`, default `False`):** Rows whose batch is another department (`CE`, `EEE`, `BuA`, …) are `is_service`. When `False`, the solver places none of them: no day, slot or room. They still show on the Faculty page and in the dashboard's teaching load, and still count toward a light load. When `True`, they are placed only in rooms with `room_pool_role = "other"`, never in CSE rooms and never online; without such a room the solver stops with `other_department_no_room`, or with `other_department_room_shortage` when they do not fit. Retake, improvement and M.Sc. groups are always ours; a retake group without a section is scheduled only when the switch is on.
15. **Contractual Faculty Mode (`employment_type = 'contractual'`):** Exempt from Permanent R7 off-day counts and Guest R5 empty-whitelist blocks; only blocked if all academic days are marked off.

### 4.3 Workbook Ingest, Rendered Upload & Security Rules (`engine/ingest.py`, `parse_rendered.py`, `security_guards.py`)
16. **Hidden / Zero-Height Row Skip:** Silently skips hidden or `height == 0` rows across ingest, distribution, and rendered-workbook parsing.
17. **Red-Row, Strikethrough & Explicit Exclude-Marker Filtering (`red_marked_row`):** Excludes rows with explicit exclude column tokens, red fill on Batch (or Section+Code), red font on Batch/Code/Teacher, or strikethrough on Batch/Code/Title (preserving CSE project rows where only Code+Title are red).
18. **Non-Timetabled Project / Thesis / Internship / Capstone Exclusion (`non_timetabled_project`):** Excludes rows with `Conducting Department` in `project`/`project/*`/`thesis`, or project/thesis/internship/capstone titles (non-lab) with blank teachers or red Code+Title.
19. **Offering Consolidation & Weekly Session Precedence:** Merges rows by `(cohort, normalized_course_code)` summing `classes_total` and collapsing co-teachers (`/ , & +`); retains blank/TBA teachers as pending; session derivation precedence: `fixed_sessions_per_week` → `ceil(classes_total / weeks_in_term)` → `Class/Week` → credit defaults → `2`.
20. **Clock-Aware Rendered-Workbook Validation (`parse_rendered.py`):** Automatic Friday Jummah overlap detection (`12:55–14:10` in `auto` mode, or `p1..p12` / `off`), auto-matching `blocked_periods` only when workbook clocks match configured settings, plus opt-in off-day / lab-room cross-checks and 9 blocking + 2 advisory counters.
21. **Zero-Trust OOXML Upload & Rate/Concurrency Guards (`security_guards.py`):** `.xlsx`-only, `<= 15 MiB` compressed, `<= 100 MiB` uncompressed, `<= 100x` ratio, `<= 2000` entries, `<= 100` sheets, rejects OLE2/encrypted/macros/ActiveX/path-traversal/executables; sliding-window `429` rate limiters (`10/60s` generate, `30/60s` parse) + `MAX_CONCURRENT_SOLVES` (`1` on Render).

### 4.4 Validation Gates, Dashboard Health & DB/Publication Rules (`validationGate.ts`, `dashboardMetrics.ts`, `supabase/`)
22. **19 Core Blocking Validation Counters (`validationGate.ts` / `solver.py::_validate`):** `missing_courses`, `under_scheduled`, `over_scheduled`, `unexpected_courses`, `teacher_clashes`, `cohort_clashes`, `room_clashes`, `same_day_sessions`, `dayoff_violations`, `blocked_period_violations`, `lab_room_violations`, `unplaced_rooms`, `lab_theory_violations`, `invalid_time_slots`, `invalid_days`, `teacher_assignment_mismatches`, `unknown_rooms`, `room_capacity_violations`, `unresolved_teachers` (+ `policy_violation_count` summing all 27 policy violation counters).
23. **Pre-Publish Safety Gates (`validationGate.ts` + `publish_routine()`):** Blocks publish if any blocking counter > 0 or `ok !== true`, if run used a private rehearsal profile (`runWasPrivatePreview`), if baseline config tables are empty without confirmation, or if co-teachers exist when `coTeacherStorageLive === false`. DB `publish_routine()` enforces admin/scoped `publish`, optimistic revision version (`40001`), optional fresh `validation_report` check, single active version per scope, and non-destructive `snapshot_rows` archival.
24. **Dashboard Scheduling Health (`0–100`) Deductions (`dashboardMetrics.ts`):** 10 weighted signals (`hard-constraints` cap ≤69, `tba-rooms` cap ≤84, `missing-room-pool` cap ≤84, `slot-capacity` cap ≤84, `room-spread`, `faculty-worst-case` 5/day, `section-worst-case` 6/day, `section-under-min` single-class day, `r7-advisory`, `baseline-incomplete`).

---

## 5. Inconsistencies Found by the Audit (All Resolved Unless Listed in §0.3)

1. **Fragmented Rule Taxonomy:** `R1`–`R15` (plus unused `R16`), `D1`–`D6` (with `D3`/`D5` leaking into UI and `D6` emitted by engine), `CD1` (engine-only, invisible in UI), `COURSE_ELIGIBILITY` / `FACULTY_DAILY_CAP` / `SECTION_DAILY_CAP` (ALL-CAPS engine tags), and 24+ unnumbered rules.
2. **Three Conflicting Pillar Groupings in React Web:**
   - `PolicyStudioStage` (Live): **2 sections**, **zero** `R*`/`D*` codes shown visibly.
   - `PolicyStudioStage` (Preview): **5 pillars** (`calendar`, `faculty`, `facilities`, `distribution`, `governance`), `ruleId` stored only as hidden `key`/`data-testid`.
   - `TimetableSettingsPage` Policy Ledger: **4 pillars** (`Batch & Section Structure`, `Faculty Availability & Workload`, `Laboratories & Course Placement`, `Classroom & Daily Grid`), stops at `R15` (omits `R16`) and bundles `max 5 classes/day` under `R6`.
3. **Mixed Numbered & Unnumbered Controls Side by Side:** `GenerateRoutineTab` and `SolverDiagnosticsPanel` show unnumbered cards (`Friday Load Minimization`, `CSE Lab Theory Overflow`, `Faculty Daily Load`, `Section Daily Load`, `Daytime Exhaustion & Online P8`, `Non-Numeric & Retake Cohorts`) directly beside numbered cards (`R3`, `R5`, `R6`, `R7`, `R8`, `R9`, `R12`+`D5`, `R13`).
4. **Minor Rule-Copy Drift Spotted Across Layers:**
   - **R12 1.0-Credit Lab Copy:** `TimetableSettingsPage` ledger & preview fixtures still say `1–1.5 Cr = 2/wk`, whereas `engine/policy_constraints.py`, `engine/ingest.py`, and `workbookCourseScanner.ts` enforce **`1.0cr -> 1/wk`, `1.5cr -> 2/wk`, `2.0cr -> 3/wk`**.
   - **Hardcoded `Friday P4` Labels:** `RoutineDistributionExplorer`, `ReviewDiffPublishStage`, `PublicAuthLayout`, and Flutter `weekly_schedule_view.dart` still hardcode `Friday P4` / `12:50–2:05 PM`, even though `friday_jummah_period` is now dynamic.
   - **R7 Dashboard Banner Copy:** `AdminDashboardPage.tsx` still says `(fewer than 2 or more than 3 declared off-days)`, even though Hybrid R7 treats `0–1` as valid auto-resolved and flags unauthorized `3` or `>3`.
   - **R8 Strict Label Dropped:** `ManageFacultyPage` shows `R8` on Soft preference and Avoided slots, drops `R8` on `Strict / Exclusive Window`, while `validationGate.ts` labels breaches `R8 Strict Faculty Window Violations`.
   - **Room Pool Naming:** `ManageRoomsPage` calls it `General Classroom` / `Tri-Semester Pool` (`tri_semester`), `CourseRoomPoolReviewModal` calls it `Theory Room` (no `R10`/`R11`/`R14`), and `StagedBatchesReferencePage` uses `Trimester` (`trimester`).
   - **Missing `POLICY_VIOLATION_LABELS` in `validationGate.ts`:** Engine emits 19 `policy_violations` keys (`r1`–`r14` + `faculty_daily_cap_violations`, `section_daily_cap_violations`, `section_min_daily_violations`, `section_daily_span_violations`, `tri_semester_room_pool_violations`), while `validationGate.ts` maps only 15 (`r1`–`r14` + `faculty_daily_cap_violations`) — the 4 newer section/tri-semester keys have no explicit label entry yet.
   - **Unused Legacy Flutter Getters:** `lib/core/models/admin_catalog_models.dart` still contains unreferenced legacy `R10`–`R14` labels (with old `1.0cr -> 2` and `3.0cr -> 3/wk` strings) left over from before `lib/features/admin/` was pruned.
