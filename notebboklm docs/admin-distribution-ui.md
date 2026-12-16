# Role 2 — Course Distribution Studio & Committee Workbench UI

## Scope

- **React Web Track 2 Workbench (`apps/web/src/features/scheduling/`):** 5-stage Committee Scheduling Workbench (`Distribution`, `Configuration`, `Readiness`, `Generate`, `Review & Publish`) + in-browser Course Distribution `.xlsx` Studio (`distributionXlsxBuilder.ts`).
- **Persistent Distribution Board & Section Eligibility (`apps/web/src/features/admin/pages/ManageCourseEligibilityPage.tsx`, `eligibilityService.ts`):** Paginated Course Distribution Matrix persisted to `public.timetable_distribution_boards` (graceful `localStorage` fallback pre-migration), `.xlsx`/TSV import with red-row & non-timetabled project filtering, and section-scoped `timetable_course_eligibility` sync (`preferred_sections text[]`, `section_constraint_mode: 'none' | 'preferred' | 'required'`).
- **Interactive Matrix & Preflight Modals (`apps/web/src/features/admin/` & `apps/web/src/features/routine/`):**
  - `DaySlotMatrixPicker.tsx` with Quick Fill (`1,2,4`, `P1-P4`, `1.2.3`) for room (`booked_slots`, `available_slots`) and faculty (`external_blocked_slots`, `available_slots`, `preferred_slots`, `avoided_slots`) matrices.
  - `workbookFacultyScanner.ts` + `ImportMissingFacultyModal.tsx` (missing/inactive faculty preflight banner & 1-click import/reactivation).
  - `workbookCourseScanner.ts` + `CourseRoomPoolReviewModal.tsx` (3-tier dynamic 5-pool room review & 1-click `catalog_courses` override modal with `theory_slot_mode`).
  - `GenerateRoutineTab.tsx` + `SolverExecutionConduit.tsx`: per-run overrides (`schedule_external_cohorts`, `allow_theory_in_cse_labs`, `low_credit_cse_theory_consecutive`, `guest_pending_availability_mode`), `60–1200s` `RulerSlider` (`600s` default), scaled polling up to 25m ceiling, and live `progress_detail` telemetry.
- **Source & Provenance Fidelity (`CD1`, Cols `A`–`L`):** Immutable `.xlsx` SHA-256 identity, `B+C` joint-section preservation, split/co-teacher arrays, formula vs. cached-value discrepancy inspection on columns `J` and `L`, and audited cell corrections (`expected_revision_version`, `SQLSTATE 40001` optimistic concurrency).
- **Live Capability Gates (`schedulingCapabilities.ts`):** Executes 13 bounded `limit(1)` RLS-protected probes unlocking **Gates A, B, C, and D** and extended catalogs (`catalog_courses`, `section_policies`, `routines.teacher_codes`) truthfully when present, failing closed when targeting unpromoted environments (never leak preview fixtures into Live Mode; never call `GET /rest/v1/` OpenAPI root or nil-UUID RPCs).

## R1–R16 Committee Policy Surface Rules

Expose clear, human-readable controls across `/admin/timetable/*`, `/admin/routine`, and `/admin/scheduling` mapped 1:1 to [`18-committee-decisions-and-policy-baseline-2026-11-04.md`](../../../../docs/timetable-audit-2026-10-20/18-committee-decisions-and-policy-baseline-2026-11-04.md):
- **7-Day Week, Dynamic Friday Jummah & Friday Minimization (`R15`):** All matrices span `Sun–Sat`; Friday Jummah slot is dynamically configured via `friday_jummah_period` (`1..12` or off, `friday_no_p4` fallback) and locked as `JUM`; Friday classes incur soft minimization (`friday_penalty_weight`).
- **Section Calendar & Load Bounds (`R1`–`R3`, `D1`):** 2 consecutive weekend days off per section (`R1`); max `±1` day off spread per batch (`R2`); hard max internal gap (`R3`); hard min-2 classes/day when reachable, `2–5` target, `6` hard cap.
- **Faculty Rules (`R4`–`R9`, `D3`, `D4`):** `permanent` / `adjunct` / `contractual` / `guest` employment types; `0–4` target, `5` hard daily cap; Hybrid `R7` off-day auto-resolution; `R6` adjunct course-band days; `R4` `external_blocked_slots`; `R5` `available_slots` + `pending_availability_mode`/`guest_pending_availability_mode`; `R8` `preferred_slots` (`soft`/`strict`) & `avoided_slots`; `R9` `is_sust_adjunct` single-half-day compactness.
- **5-Pool Rooms, Tri-Semester Isolation & Grid (`R10`–`R15`, `D2`, `D5`):** Unified 5-pool `room_pool_role` (`general`, `gallery`, `cse_lab`, `ecl_lab`, `physics_lab`), `booked_slots`, `unavailable_days`, `calendar_pool` (`all | bi_semester | tri_semester`), `allow_theory_in_cse_labs`, `R12` sessional credit counts & opt-in `allow_sessional_across_break` (default `false`), `R13` `low_credit_cse_theory_consecutive` + per-course `theory_slot_mode` + ML exception, `R14` active room pool, and `R15` 6/7-slot grid with dynamic midday break.

## Guardrails

- Load [`react-web-academic-design-system`](../../react-web-academic-design-system/SKILL.md) + [`ui-backend-policy-correlation`](../../ui-backend-policy-correlation/SKILL.md) before modifying workbench or configuration controls.
- Obtain explicit owner approval before material workflow or layout redesigns.
- Keep baseline rules neutral ("Checkbox Off = Gray") and mark manual overrides with corner-triangle provenance indicators + Radix Tooltips.
