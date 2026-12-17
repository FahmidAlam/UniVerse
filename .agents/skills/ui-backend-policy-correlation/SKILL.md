---
name: ui-backend-policy-correlation
description: Enforces strict 1:1 correlation between UI/UX controls (React Web apps/web/ and Flutter Mobile lib/), Supabase/FastAPI backend contracts, and Routine Committee policies (R1-R16, D1-D6, CD1). Prevents fabricated UI matrices, dead controls, and visual redesign drift.
---

# UI/UX & Backend Policy Correlation Skill

## 1. Core Mandate (Zero Fabrication Across Both Clients)
0. **Canonical Rule Registry Governance:** Always pair this skill with [`scheduling-rule-registry-governance`](../scheduling-rule-registry-governance/SKILL.md) whenever adding, naming, grouping, or surfacing any scheduling, validation, ingest, room, faculty, section, or governance rule. Pull rule IDs (`CAL-*`, `SEC-*`, `FAC-*`, `CRS-*`, `RM-*`, `ING-*`, `GOV-*`), plain-English titles, domain pillars, and `legacy_ids` (`R1`–`R16`, `D1`–`D6`, `CD1`) strictly from the single-source-of-truth registry.
1. **Respect Separated Client Governance:**
   - **React Web (`apps/web/`):** Primary Administrator & Routine Committee console under **UniVerse Academic Ledger** (`tokens.css` — X-Grade Carbon Obsidian Dark + Crisp Daylight Light + X-Azure).
   - **Flutter Mobile (`lib/`):** Student & Teacher mobile app (Android + continuous iOS compatibility) under **Obsidian Orbit** (`AppColors`, `AppTheme.dark`). Legacy Flutter Web (`web/`, `lib/features/admin/`) is **PRUNED** — never build web or admin features in Flutter.
2. **Zero Unbacked UI Matrices or Fake Persistence:** Never render a UI matrix, chart, toggle, or toast that does not map 1:1 to:
   - A verified Supabase table column or RPC (`supabase/migrations/`),
   - A real FastAPI / CP-SAT payload field (`engine/domain.py`, `engine/policy_constraints.py`, `engine/room_policy.py`, `engine/solver.py`, `engine/distribution.py`), OR
   - An explicit Routine Committee rule (`docs/timetable-audit-2026-10-20/18-committee-decisions-and-policy-baseline-2026-11-04.md`, `16-committee-traceability-2026-11-04.md`, `docs/Routine Generation System.pdf`) — clearly badged as **Unavailable / Fail-Closed** if a target environment has not yet promoted the corresponding migration.
3. **Progressive Disclosure ("Invisible UI" Until Needed):** Keep untouched baseline rules in neutral slate ("Checkbox Off = Gray"); reveal conditional fields contextually (e.g., `SUST` compactness or external window controls only for Adjunct/Guest/External faculty) and tuck secondary details into docked inspectors or modals.

## 2. Mandatory Pre-Implementation Correlation Check
Before adding or modifying any data-bound control in `apps/web/src/features/` or `lib/features/`, verify:
- **UI Control & Surface:** Exact component/widget and route.
- **State & Type Owner:** Exact TypeScript type/store/TanStack Query hook (`apps/web/`) or Dart model/`SafeChangeNotifier` (`lib/`).
- **Backend / Solver Target:** Exact Supabase table column / RPC or FastAPI payload key.
- **Operational Boundary:** **Live-Wired** (persists to Supabase/FastAPI on full 42-table schema) vs. **Fail-Closed Fallback** (gracefully gated behind `schedulingCapabilities.ts` Gates A–D or optional-column probes when targeting an unpromoted project).

## 3. Routine Committee Policy-to-UI Rules (`R1`–`R16`, `D1`–`D6`, `CD1`)
- **7-Day Week, Dynamic Friday Jummah & Friday Load Minimization (`R15`):** All matrices and day strips span `Sun–Sat` (7 days). Friday midday prayer slot is dynamically configured via `friday_jummah_period` (`1..12` or off; `friday_no_p4` legacy fallback) and enforced as a hard block (`JUM`). Friday classes incur soft minimization (`friday_penalty_weight` / `friday_load_penalty_weight`, default `45`) without breaking feasibility.
- **Section Calendar, Daily Load Bounds & Gap Integrity (`R1`–`R3`, `D1`):** 2 consecutive weekend days off per section (`R1`); max `±1` day off spread within a batch (`R2`); hard max internal section gap (`R3`, `<= 2`, policy default `1`) counting blocked/Jummah slots honestly; section daily bounds enforce hard min-2 classes/day whenever mathematically reachable, `2–5` target, and `6` hard cap (`section_min_classes_per_day`, `section_target_max_classes_per_day`, `section_hard_max_classes_per_day`).
- **Faculty Categories, Daily Caps, Windows & Compactness (`R4`–`R9`, `D3`, `D4`):**
  - Categories (`employment_type`): `permanent`, `adjunct`, `contractual`, `guest`.
  - Faculty daily cap: `0–4` target, `5` hard cap (`faculty_target_max_classes_per_day`, `max_faculty_classes_per_day`).
  - Hybrid `R7` off-day resolution (`auto_resolve_undeclared_off_days` default `true`) resolves undeclared/partial permanent off-days to 2 off-days with provenance (`declared`, `partial_hybrid`, `solver_resolved`); `allow_three_off_days` allows 3.
  - Adjunct bands (`R6`): `2` courses → `1–2d`, `3` → `3–4d`, `4+` → `4–5d`.
  - Slot windows (edited via `DaySlotMatrixPicker` with Quick Fill): `external_blocked_slots` (`R4`), `available_slots` (`R5`), `preferred_slots` + `preferred_slots_mode` (`soft | strict`, `R8`), `avoided_slots` (`R8`), `pending_availability_mode` / `guest_pending_availability_mode` (`strict_whitelist | open_until_declared`), and `SUST` compactness (`is_sust_adjunct`, `R9`).
- **5-Pool Rooms, Tri-Semester Isolation, Overflow & Online Minimization (`R10`–`R15`, `D2`, `D5`):**
  - Unified 5-pool `room_pool_role`: `general`, `gallery`, `cse_lab`, `ecl_lab` (`R10` EEE-shared), `physics_lab` (`R11` Physics exclusive) — plus `booked_slots`, `unavailable_days`, and `calendar_pool` (`all | bi_semester | tri_semester`) for tri-semester room isolation.
  - CSE lab theory overflow (`allow_theory_in_cse_labs`, default `false`) strictly prioritizes sessionals before allowing CSE theory spillover.
  - Credit & block rules: `1.0cr lab -> 1/wk`, `1.5cr -> 2/wk`, `2.0cr -> 3/wk` (`R12`, optional `allow_sessional_across_break` D5 default `false`); `R13` 2-credit CSE theory controlled by `low_credit_cse_theory_consecutive` + per-course `theory_slot_mode` (`default | consecutive_pair | single_slot`) + committee ML exception; 3-credit theory spread (`three_credit_theory_spread`).
  - 100% daytime exhaustion + last-resort online slot minimization (adaptive 2-phase solve + post-solve pull-in; labs never online).
- **Course Assignments & Non-Numeric Cohorts (`CD1`, Cols `A`–`L`):**
  - Immutable `.xlsx` SHA-256 provenance, `B+C` joint sections, co-teacher `teacher_codes[]`, the workbook's No. Of Classes, Class Duration and Class/Week columns ignored (classes per week come from Settings or the course), red-row & non-timetabled project exclusion, Course Assignments (`timetable_distribution_boards`, written by both file import and in-app edits, with no separate eligibility list), and `schedule_external_cohorts` toggle.

## 4. Verification Protocol
- **React Web (`apps/web/`):** `npm --prefix apps/web run typecheck` + `npm --prefix apps/web test` (verify exact DB payload contracts and WCAG AA tokens).
- **Flutter Mobile (`lib/`):** `flutter analyze` + `flutter test --exclude-tags visual_capture`.
- **Engine (`engine/`):** `.\.venv\Scripts\python.exe -m pytest tests -q` whenever solver/distribution contracts touch Python.
