# Role 2 — Course Assignments & Committee Rules UI

## Scope

- **Committee Rules (`apps/web/src/features/scheduling/pages/CommitteeRulesPage.tsx`):** solver rules only. The other Workbench stages are removed; old links redirect to the page that owns the data.
- **Course Assignments (`apps/web/src/features/admin/pages/ManageCourseAssignmentsPage.tsx`, `courseAssignmentsService.ts`, `courseAssignments.ts`):** The one list of who teaches which course in which section, saved in `public.timetable_distribution_boards`. File import (red rows and projects without classes skipped) and in-app edits write the same rows. Never add a second list of allowed or blocked teachers.
- **Interactive Matrix & Preflight Modals (`apps/web/src/features/admin/` & `apps/web/src/features/routine/`):**
  - `DaySlotMatrixPicker.tsx` with Quick Fill (`1,2,4`, `P1-P4`, `1.2.3`) for room (`booked_slots`, `available_slots`) and faculty (`external_blocked_slots`, `available_slots`, `preferred_slots`, `avoided_slots`) matrices.
  - An import never creates a batch, course or teacher silently: unknown ones are listed with a link to the page that owns them. A row in Course Assignments edits only the teacher, including `N1`, `N2`… (to be appointed) and the Appoint flow.
  - Course title, credit, type, room rule and any exception to the normal classes per week are edited only in Courses. Special courses (ACM) never go to the solver; placing them by hand is optional.
  - `GenerateRoutineTab.tsx` + `SolverExecutionConduit.tsx`: no settings of their own except the time limit (`60–1200s`, `600s` default); scaled polling up to 25m ceiling and live `progress_detail` telemetry.
- **Source & Provenance Fidelity (`CD1`, Cols `A`–`L`):** Immutable `.xlsx` SHA-256 identity, `B+C` joint-section preservation, split/co-teacher arrays, columns `J`–`L` (class counts) never used for scheduling, and audited cell corrections (`expected_revision_version`, `SQLSTATE 40001` optimistic concurrency).
- **Live Capability Gates (`schedulingCapabilities.ts`):** Executes 13 bounded `limit(1)` RLS-protected probes detecting extended catalogs (`catalog_courses`, `section_policies`, `routines.teacher_codes`) truthfully when present, failing closed when targeting unpromoted environments (never leak preview fixtures into Live Mode; never call `GET /rest/v1/` OpenAPI root or nil-UUID RPCs).

## R1–R16 Committee Policy Surface Rules

Expose clear, human-readable controls across `/admin/timetable/*`, `/admin/routine`, and `/admin/scheduling` (Committee Rules) mapped 1:1 to [`18-committee-decisions-and-policy-baseline-2026-11-04.md`](../../../../docs/timetable-audit-2026-10-20/18-committee-decisions-and-policy-baseline-2026-11-04.md):
- **7-Day Week, Dynamic Friday Jummah & Friday Minimization (`R15`):** All matrices span `Sun–Sat`; Friday Jummah slot is dynamically configured via `friday_jummah_period` (`1..12` or off, `friday_no_p4` fallback) and locked as `JUM`; Friday classes incur soft minimization (`friday_penalty_weight`).
- **Section Calendar & Load Bounds (`R1`–`R3`, `D1`):** 2 consecutive weekend days off per section (`R1`); max `±1` day off spread per batch (`R2`); hard max internal gap (`R3`); hard min-2 classes/day when reachable, `2–5` target, `6` hard cap.
- **Faculty Rules (`R4`–`R9`, `D3`, `D4`):** `permanent` / `adjunct` / `contractual` / `guest` employment types; `0–4` target, `5` hard daily cap; Hybrid `R7` off-day auto-resolution; `R6` adjunct course-band days; `R4` `external_blocked_slots`; `R5` `available_slots` + `pending_availability_mode`/`guest_pending_availability_mode`; `R8` `preferred_slots` (`soft`/`strict`) & `avoided_slots`; `R9` `is_sust_adjunct` single-half-day compactness.
- **5-Pool Rooms, Tri-Semester Isolation & Grid (`R10`–`R15`, `D2`, `D5`):** Unified 5-pool `room_pool_role` (`general`, `gallery`, `cse_lab`, `ecl_lab`, `physics_lab`), `booked_slots`, `unavailable_days`, `calendar_pool` (`all | bi_semester | tri_semester`), `allow_theory_in_cse_labs`, `R12` sessional credit counts & opt-in `allow_sessional_across_break` (default `false`), `R13` `low_credit_cse_theory_consecutive` + per-course `theory_slot_mode` + ML exception, `R14` active room pool, and `R15` 6/7-slot grid with dynamic midday break.

## Guardrails

- Load [`react-web-academic-design-system`](../../react-web-academic-design-system/SKILL.md) + [`ui-backend-policy-correlation`](../../ui-backend-policy-correlation/SKILL.md) before modifying rules or configuration controls.
- Obtain explicit owner approval before material workflow or layout redesigns.
- Keep baseline rules neutral ("Checkbox Off = Gray") and mark manual overrides with corner-triangle provenance indicators + Radix Tooltips.
