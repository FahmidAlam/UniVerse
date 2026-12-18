# 02 — Timetable Engine & CP-SAT Solver Architecture

**Primary Sources:** `engine/main.py`, `engine/auth.py`, `engine/security_guards.py`, `engine/job_store.py`, `engine/preflight.py`, `engine/policy_constraints.py`, `engine/parse_rendered.py`, `engine/distribution.py`, `engine/ingest.py`, `engine/solver.py`, `engine/committee_problem.py`, `engine/committee_solver.py`, `engine/committee_checks.py`, `engine/readiness.py`, `engine/job_resume.py`, `engine/room_policy.py`, `engine/render.py`, `engine/domain.py`, `engine/legacy_mapping.py`, `engine/config.json`, `engine/requirements.txt`, `engine/Procfile`, `engine/runtime.txt`, `render.yaml`, `apps/web/src/features/routine/`, `apps/web/src/features/admin/services/settingsService.ts`, `docs/timetable-audit-2026-10-20/18-committee-decisions-and-policy-baseline-2026-11-04.md`, `16-committee-traceability-2026-11-04.md`.

---

## 1. Module-by-Module Architecture & Execution Pipeline (`20` Modules)

`[VERIFIED: Repo Source]`

```mermaid
flowchart LR
    Web["React Web Admin Console<br/>(apps/web/ · Bearer JWT)"] -->|"/generate · /parse-rendered-workbook<br/>/validate-policy-readiness · /jobs"| Main["engine/main.py<br/>FastAPI v2.0.0 + Lifespan Sweep"]
    Main --> Auth["engine/auth.py<br/>Supabase JWT + profiles.role=='admin'<br/>+ 2027 sb_ keys + ALLOWED_ORIGINS"]
    Main --> Guards["engine/security_guards.py<br/>OOXML Preflight + RateLimiter (429)<br/>+ ConcurrencyGuard (max 1 Render)"]
    Main --> ParseR["engine/parse_rendered.py<br/>Phase 3B OOXML XML-Direct Parser<br/>+ Clock-Aware Jummah Validation"]
    Main --> Pre["engine/preflight.py<br/>Gate C Policy Readiness Validator"]
    Main --> Dist["engine/distribution.py<br/>Immutable SHA-256 SourceWorkbook<br/>+ CellCorrection Overlays"]
    Dist --> Ingest["engine/ingest.py<br/>Row-5 Headers · Red/Project Exclusion<br/>Co-Teachers · B+C · Credit Precedence"]
    Ingest --> Pol["engine/policy_constraints.py<br/>+ engine/room_policy.py<br/>Canonical rules · 5-Pool Rooms · Hybrid off-days"]
    Pol --> Solver["engine/solver.py<br/>2-Phase Online Minimization CP-SAT<br/>5-Pass Room Alloc + Pull-In + _validate"]
    Pol --> Com["engine/committee_solver.py<br/>Day plan, then each day with its rooms<br/>used when committee rules are set"]
    Com --> Solver
    Com <--> Resume["engine/job_resume.py<br/>public.solver_job_inputs<br/>saved input + checkpoint"]
    Main --> Ready["engine/readiness.py<br/>Ready check before solving"]
    Solver --> Render["engine/render.py<br/>Dynamic Semester/Break/Day-Off .xlsx"]
    Main <--> Store["engine/job_store.py<br/>public.solver_jobs + Storage timetables<br/>+ Heartbeat & Orphan Sweep"]
```

### 1.1 Module Responsibilities

| File | Responsibility & Key Symbols |
| :--- | :--- |
| `engine/main.py` | FastAPI v2.0.0 ASGI service, `CORSMiddleware` + unhandled-500 CORS header preservation, lifespan daemon thread that resumes interrupted jobs and marks the ones without saved input as failed, 10 HTTP routes, and background `_run_job` pipeline worker with heartbeat thread and `gc.collect()` memory hygiene. |
| `engine/auth.py` | Supabase GoTrue JWT + `public.profiles.role == 'admin'` verification (`ENGINE_AUTH_MODE=optional\|enforced`), 60s SHA-256 verification cache, exact-origin `ALLOWED_ORIGINS` parser, and 2027 opaque `sb_secret_...`/`sb_publishable_...` key compatibility (omitting `Authorization: Bearer` on PostgREST when `service_key.startswith("sb_")`). |
| `engine/security_guards.py` | Zero-trust OOXML preflight (`validate_xlsx_upload`: strict `.xlsx`, `<= 15 MiB` compressed, `<= 100 MiB` uncompressed, `<= 2000` entries, `<= 100` sheets, ZIP-bomb ratio bound, rejects OLE2/encrypted ZIP/path traversal/`vbaProject.bin`/ActiveX/embedded binaries/15 executable extensions, requires `xl/workbook.xml`), sliding-window `RateLimiter` (`429` + `Retry-After`), and `ConcurrencyGuard`. |
| `engine/job_store.py` | Durable PostgreSQL (`public.solver_jobs`) + Storage (`timetables/solver_jobs/{job_id}.xlsx`) job persistence with bounded in-memory fallback (`_MEMORY_JOBS`, max 12), lightweight `get_job_status` reads (omitting multi-MB `rows`/`report`), RAM byte eviction after Storage upload, `15s` heartbeat, `45s` stale-job detection, and startup orphan sweep. |
| `engine/domain.py` | Immutable Schema-v1 `AcademicCatalog` dataclasses + typed Gate C policy models (`CommitteePolicySnapshot` 27 fields with deterministic `policy_hash()`, `PolicySnapshot`, `FacultyPolicyProfile`, `RoomPolicyProfile`, `CoursePolicyProfile`, `SlotWindow`, `SectionWeekendOverride`, `AdjunctDayBandPolicy`), wired into `main.py`, `preflight.py`, `policy_constraints.py`, and `solver.py`. |
| `engine/preflight.py` | Gate C strictly non-mutating server preflight policy & catalog readiness validator (`validate_policy_readiness`). Every check carries a canonical `rule_id` plus `legacy_rule`/`legacy_ids`; the report lists `rule_coverage` and `legacy_rule_coverage`. |
| `engine/rule_registry.py` | Single source of truth for the 53 canonical rules in 7 domains (`CAL`, `SEC`, `FAC`, `CRS`, `RM`, `ING`, `GOV`): titles, legacy IDs, conflict codes, preflight checks, violation keys and database targets. Mirrored to the web by `engine/tools/sync_rule_registry.py`. |
| `engine/distribution.py` | Immutable SHA-256 `SourceWorkbook` & `DistributionDraft`, audited `CellCorrection` (`row >= 6`, `col A..L`) / `CorrectionRevision` overlays, formula vs. cached-value verification on `J`/`L`, and persisted-revision replay boundary. |
| `engine/ingest.py` | Row-5 `Course Distribution` parser: excludes hidden/zero-height, red-highlighted/strikethrough, and non-timetabled project/thesis rows; collapses split-teacher rows; preserves `B+C` joint sections, co-teachers, pending (`TBA`) faculty; enforces credit/session precedence and `schedule_external_cohorts`. |
| `engine/room_policy.py` | Canonical room alias resolver (`room_key` with cycle guard), unified **5-pool room roles** (`general`, `gallery`, `cse_lab`, `ecl_lab`, `physics_lab`, plus `other`), dynamic 3-tier course room-pool classification (`[pool:theory\|gallery\|cse_lab\|ecl_lab\|physics_lab]`), `theory_slot_mode` (`default\|consecutive_pair\|single_slot`), CSE lab theory overflow check, and clock/window overlap predicates. |
| `engine/policy_constraints.py` | CP-SAT committee-policy constraint builder (`add_policy_constraints`), grid/break topology (`build_grid_topology`), presolve validator, Pigeonhole online lower bound (`compute_theoretical_min_online`), structured infeasibility diagnostics (`diagnose_infeasibility`, conflicts carry `rule`, `rule_id`, `legacy_rule`, `legacy_ids`), and independent post-solve compliance validator (`validate_policy_compliance`). |
| `engine/solver.py` | Config normalizer, adaptive 2-phase CP-SAT online-minimization solver with live `progress_detail` telemetry, 5-pass greedy room allocator (`_assign_rooms`), deterministic 0-hop/1-hop post-solve online pull-in (`_pull_online_sessions_into_free_daytime_rooms`), and `_validate`. |
| `engine/committee_problem.py` | Turns the distribution and settings into one problem (courses, teachers, sections, rooms, days). The solver, the repair step and the final checks all read rules from here. Holds no semester value. |
| `engine/committee_solver.py` | Day-by-day solver for the committee policy (§3.1). Chooses times and rooms together, saves a checkpoint after every step, and reports "impossible" only with proof. `direct_conflicts` names the problems that can be found without solving. |
| `engine/committee_checks.py` | Independent checks of the committee rules. Reads only the finished rows and the settings, so a hand-edited routine is judged like a generated one. |
| `engine/readiness.py` | The Ready check: the solver's own input checks plus weekly room capacity, teacher-type, matrix and semester checks. Changes nothing. |
| `engine/job_resume.py` | Saved input, checkpoint and lease for each running job in the admin-only table `solver_job_inputs`. Stops after 3 automatic restarts without a newly finished step. Unfinished inputs are deleted after 14 days. |
| `engine/render.py` | Dynamic Excel routine renderer cloning `templates/CSE_Routine_TEMPLATE.xlsx` (`DATA_LAST_ROW = 90`, `88` cohorts/sheet): 3-tier semester banner resolution, dynamic period/break column layout, uniform single-column Friday `BREAK`, rebuilt `Student Day Off` & `Teacher Day Off` sheets, `TBA` legend, and full legacy scaffolding stripping. |
| `engine/parse_rendered.py` | Phase 3B strictly non-mutating OOXML XML-direct parser (`zipfile` + `xml.etree.ElementTree`, zero macro/formula execution) supporting 7-day Leading University sheets and fallback tabular workbooks, `ClockTime` sequence repair, footer room aliases, and clock-aware Friday Jummah (`auto`/`p<N>`/`off`) & clash validation. |
| `engine/legacy_mapping.py` | Read-only quarantine (`quarantine_unapproved`) for legacy rows lacking approved academic catalog mappings. |
| `requirements.txt` / `render.yaml` / `runtime.txt` | Python **3.12.7** across `runtime.txt`, `.python-version`, and `render.yaml`. Dependencies: `fastapi>=0.110`, `uvicorn[standard]>=0.29`, `ortools>=9.10`, `openpyxl>=3.1`, `python-multipart>=0.0.9`, `httpx>=0.27` (`requirements-dev.txt` adds `pytest>=8.0`). |

---

## 2. Complete HTTP API Contract (`10` Endpoints) & Runtime Configuration

`[VERIFIED: Repo Source]` (`engine/main.py`, `engine/auth.py`, `engine/security_guards.py`, `render.yaml`)

| Method & Path | Auth & Guard Gates | Request Inputs | Response Schema & Status Codes |
| :--- | :--- | :--- | :--- |
| `GET /` *(no `/health` route)* | **Public** | None | `200 OK`: `{"service": "universe-timetable-engine", "version": "2.0.0", "ok": true, "auth_mode": "optional"\|"enforced"}`. |
| `POST /api/timetable/parse-rendered-workbook` | Admin JWT + `PARSE_RATE_LIMITER` (`30`/60s) + `validate_xlsx_upload` | Multipart: `file` (`.xlsx <= 15 MiB`), optional JSON `config`, `subject_titles`, `validation_policy` | `200 OK`: `rows`, `service_rows`, `warnings`, `stats`, `validation`, `detected_format`, `sheet_names`, `detected_periods`, `detected_break`, `detected_semester`, `detected_jummah_period`. (`400`/`401`/`403`/`413`/`429`/`503`). |
| `POST /api/timetable/validate-policy-readiness` | Admin JWT + `PARSE_RATE_LIMITER` (`30`/60s) | JSON: `policy_snapshot`, `faculty`/`teachers`, `rooms`, `courses`, `sections`, `settings`, optional `offerings` | `200 OK`: `ok`, `policy_hash`, `allow_sessional_across_break`, `checks`, `blockers`, `warnings`, `summary`, `rule_coverage`. |
| `POST /api/timetable/check` | Admin JWT + `PARSE_RATE_LIMITER` (`30`/60s) + `validate_xlsx_upload` | Multipart: `file`, optional JSON `config`, `source_contract` | `200 OK`: blockers (stop the solver), warnings, notes, and weekly capacity per room type. Runs the same checks as `/generate`; changes nothing. |
| `POST /api/timetable/check-routine` | Admin JWT + `PARSE_RATE_LIMITER` (`30`/60s) | JSON: `rows` (as for `/export`), `config` | `200 OK`: `checked`, `ok`, `rules[]`, `unchecked_classes`. The final check of a generated routine, for one edited by hand. Saves nothing. (`400` without settings or with bad rows; `413`; `429`). |
| `POST /api/timetable/generate` | Admin JWT + `GENERATE_RATE_LIMITER` (`10`/60s) + `validate_xlsx_upload` + `SOLVE_CONCURRENCY_GUARD` | Multipart: `file`, optional JSON `config`, `source_contract`, `time_limit_s` (default **`600.0`**, clamped **`1.0..3600.0`**), `scheduling_scope_id`, `revision_id`, `revision_version`, `policy_snapshot_id`, `semester_label`, `semester`, `input_fingerprint` | `200 OK`: `{"job_id": "<12-hex>", "survives_restart": true\|false}`. `survives_restart` is `false` when the input could not be saved. Spawns async `_run_job` backed by `job_store`. |
| `POST /api/timetable/jobs/{job_id}/resume` | Admin JWT + `GENERATE_RATE_LIMITER` (`10`/60s) | Path `job_id`; query `start_over` (default `false`), `input_fingerprint` | `200 OK`: `{"job_id", "state"}`. Continues a failed job from its last finished step, always with the saved input. `404` unknown job, `409` the settings changed or the job is already being continued, `410` the saved input is gone. |
| `GET /api/timetable/jobs` | Admin JWT | Query: `revision_id`, `scheduling_scope_id`, `limit` (`1..100`, default `20`) | `200 OK`: `{"jobs": [summary_dict, ...]}` from `public.solver_jobs`. |
| `GET /api/timetable/status/{job_id}` | Admin JWT | Path `job_id` | Lightweight status: `job_id`, `state`, `progress`, live **`progress_detail`** (`phase`, `label`, `online_floor`, `online_current`, `daytime_utilization_pct`, `days_done`, `days_total`), `resume_count`, `can_resume`, D6 `outcome`/`raw_status`/`termination_reason`/`proven_infeasible`/`conflicts`, Gate D IDs, `workbook_storage_path`, timestamps, plus `stats`/`validation`/`source_contract`/`soft_metrics` on `done` or `error` on `failed`. |
| `GET /api/timetable/result/{job_id}` | Admin JWT | Path `job_id` | Full result: `rows`, `service_rows`, `stats`, `validation`, `soft_metrics`, `outcome`, `raw_status`, `termination_reason`, `proven_infeasible`, `conflicts`, `report`, `source_contract`, `has_workbook`, Gate D IDs. (`409` while running; `404` if unknown). |
| `GET /api/timetable/download/{job_id}` | Admin JWT | Path `job_id` | Binary `.xlsx` (`Content-Disposition: attachment; filename="CSE_Routine_<label>.xlsx"`). |

### 2.1 Render 512 MB Tuning & Environment Variables (`render.yaml`)

- **Memory & Concurrency:** `SOLVER_NUM_WORKERS=1`, `SOLVER_WORKERS=1`, `SOLVER_MAX_MEMORY_MB=320`, `SOLVER_LINEARIZATION_LEVEL=0`, `MAX_CONCURRENT_SOLVES=1`, `--workers 1` in `uvicorn`. For large models (`>= 200` sessions with `linearization_level == 0`), CP-SAT disables probing (`cp_model_probing_level = 0`) and caps presolve iterations (`1`).
- **Auth & CORS:** `ENGINE_AUTH_MODE=enforced` (in hosted Render env; `optional` fallback only when unset, e.g. local dev), `ALLOWED_ORIGINS` (exact origins, no trailing slashes), `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` / `SUPABASE_SECRET_KEY`, `SUPABASE_ANON_KEY` / `SUPABASE_PUBLISHABLE_KEY`.
- **Durability & Rate Limits:** `SOLVER_HEARTBEAT_INTERVAL_S=15.0`, `STALE_JOB_TIMEOUT_S=45.0`, `JOB_STORE_TIMEOUT_S=15.0`, `RATE_LIMIT_WINDOW_S=60`, `RATE_LIMIT_GENERATE_MAX=10`, `RATE_LIMIT_PARSE_MAX=30`.
- **Staging Note:** Because hosted Render (`https://universe-timetable-engine.onrender.com`) validates Production Supabase (`yxqyrjyzxitrgkhgauli`) JWTs, Staging (`oqwvxplteqtlrhktsplj`) E2E engine tests run local `uvicorn` pointed at Staging Supabase.

---

## 3. Code-Verified Committee Rule Matrix

Canonical IDs come first, with the original committee references in brackets. The full crosswalk is in [`SYSTEM_RULES_EXACT_INVENTORY.md`](../audit/SYSTEM_RULES_EXACT_INVENTORY.md) §0.

`[VERIFIED: Repo Source]` (`engine/policy_constraints.py`, `engine/solver.py`, `engine/room_policy.py`, `engine/ingest.py`, `engine/preflight.py`, `engine/render.py`)

| Rule / Decision | Committee Requirement | Implemented Engine & DB Contract |
| :--- | :--- | :--- |
| **SEC-01, SEC-02** (R1, R2, D1) | Consecutive 2-day weekend per section (`R1`); batch off-day spread `<= 1` (`R2`). | **Implemented:** `section_policies.weekend_override_days` + `CommitteePolicySnapshot.default_section_weekend` / `batch_max_off_day_spread`; cyclic 2-day pair `wk_vars` (`AddExactlyOne`) + hard `max_off - min_off <= spread` per batch. |
| **SEC-03, SEC-04** (R3) | Forbid internal gaps exceeding configured max (`<= 2`, default `1`), counting blocked/Jummah slots honestly; target `2–5` classes/day, hard cap `6`, hard min-2 when reachable. | **Implemented:** Universal chronological `day_grid_pidx` gap constraints + soft hole penalties (`35`/`70`); native CP-SAT domain hole `[0, min..cap]` for hard min-2 when mathematically reachable; hard cap `<= 6` + worst-case 6th-class penalty (`5000`) + edge-anchored packing. |
| **FAC-01** (R4) | Block CSE faculty's external teaching slots. | **Implemented:** `timetable_faculty.external_blocked_slots` enforced as hard interval exclusion (`slot_overlaps_window`) and re-checked in `validate_policy_compliance`. |
| **FAC-02** (R5) | External/guest faculty scheduled only within declared `available_slots`. | **Implemented:** Hard-restricted to `available_slots`; undeclared guests governed by `pending_availability_mode` / `guest_pending_availability_mode` (`strict_whitelist` presolve `INPUT_ERROR` vs. `open_until_declared` with preflight warning). |
| **FAC-03** (R6, D4) | The number of section assignments sets an adjunct's most teaching days (`2 -> 2`, `3 -> 3`, `4 -> 4`, `5+ -> 5`). | **Implemented:** `policy_constraints.section_assignments` counts each course in each section once, whatever its classes per week. The limits and hard or soft come from `policy_payload`. |
| **FAC-04, FAC-07** (R7, D3) | Permanent faculty 2 off-days (3 with `allow_three_off_days`); non-off days are attendance days; `0–4` target, `5` hard daily cap; on a teaching day at least `2` classes. | **Implemented:** **Hybrid R7** (`auto_resolve_undeclared_off_days=True`) resolves 0–1 declared off-days to 2 off-days with provenance (`declared`, `partial_hybrid`, `solver_resolved`); hard faculty cap `<= 5` (`FACULTY_DAILY_CAP` diagnostics) + 5th-class soft penalty (`150`); `faculty_min_classes_per_day` is hard, and only a teacher whose own week makes it impossible is exempt; `count_booked_in_daily_load` (off) counts booked slots toward both limits; supports `'permanent' | 'adjunct' | 'contractual' | 'guest'`. |
| **FAC-05** (R8) | Preferred slots come first; avoided slots are discouraged. | **Implemented:** preferred slots are filled before any other. A class goes outside only when that is proven necessary, never because time ran out. A guest (`employment_type = 'guest'` or `is_sust_adjunct`) and anyone with `preferred_slots_mode = 'strict'` never leaves them. `avoided_slots` is a weighted penalty. |
| **FAC-06** (R9) | SUST adjunct compactness (max gap `<= 2` hard, single half-day soft). | **Implemented:** `is_sust_adjunct` hard internal gap `<= sust_adjunct_max_gap` + soft cross-break split penalty (`25`). |
| **RM-03, RM-04** (R10, R11) | Exclusive `ECL` (EEE) and `Physics Lab` pools + room windows. | **Implemented:** Unified 5-pool `room_pool_role` (`general`, `gallery`, `cse_lab`, `ecl_lab`, `physics_lab`), dynamic 3-tier classification (`[pool:...]`, `is_physics_lab`, heuristics), per-room `available_slots`/`booked_slots`/`unavailable_days`, hard Phase 1 pool bounds & Phase 2 exclusive room binding. |
| **Tri-Semester & Overflow** | Isolate tri-semester rooms (`calendar_pool = 'tri_semester'`); optional CSE lab theory overflow. | **Implemented:** Trimester cohorts (`section_policies.calendar_system = 'trimester'`) get dedicated Phase 1 bounds & 5-pass Phase 2 priority; `allow_theory_in_cse_labs` enforces strict sessional priority before CSE theory spillover (soft penalty `12`). |
| **CRS-01** (R12, D5) | Sessional credit counts (`1cr->1`, `1.5cr->2`, `2cr->3`), 2+1 consecutive same-lab pairing, opt-in break crossing. | **Implemented:** Credit-derived counts, coupled `r12_pair_vars` sharing one lab room, `allow_sessional_across_break` defaulting `False`. |
| **CRS-02** (R13, D2) | 2-credit theory is 1 slot a week; a course marked as a double class gets 2 slots together; 3-credit spread. | **Implemented:** `classes_per_week` in Settings decides, and `catalog_courses.theory_slot_mode` marks the exceptions. `three_credit_theory_spread` keeps its meaning. The old `low_credit_cse_theory_consecutive` switch is ignored. |
| **RM-01, RM-05, CAL-01 to CAL-05** (R14, R15) | Active room pool (incl. non-digit room names), 6/7-slot dynamic grid, dynamic break, dynamic Friday Jummah, Friday minimization & last-resort online minimization. | **Implemented:** Non-digit room names retained; `daily_slot_count` (`6\|7`); dynamic midday break detection; `friday_jummah_period` (`1..12` or off); Friday load penalty (`45`); Pigeonhole lower bound + **adaptive 2-phase online minimization** + deterministic 0-hop/1-hop post-solve pull-in (labs never online). |
| **FAC-09** | Every teacher has at least 2 days off; permanent and contractual staff with a light load get a third when possible. | **Implemented:** hard weekly limit in the day plan for everyone, declared or not; light-load day is a preference. Checked again on the finished rows, and a violation blocks publishing. |
| **FAC-10** | Adjunct with 2 weekly classes: back to back on one side of the break. Others: short gaps, never over 2. | **Implemented:** hard maximum gap and pair, soft preferred gap. |
| **SEC-07, SEC-08** | Class days per week by calendar; days to avoid, released in a set order. | **Implemented:** target (soft) and maximum (hard) per calendar; `section_policies.avoid_days` and `avoid_day_rank`. |
| **SEC-06** | Classes our teachers take for other departments stay out of the routine. | **Implemented:** left out by default. With `schedule_external_cohorts` on, they use only rooms with `room_pool_role = 'other'`, never CSE rooms and never online. Too few such rooms is reported before solving. |
| **CAL-07** | A section's Friday classes are all before or all after Jummah, however many there are. | **Implemented:** `friday_layout` on/off in the policy. The boundary is the saved `friday_jummah_period`, never the midday break. |
| **SEC-09, SEC-10, SEC-11** | A two-class day is never only the last two slots; required days off; total empty slots a day. | **Implemented:** SEC-09 is always on. `section_policies.required_off_days` is hard. `section_max_total_gaps` (default `1`) is separate from the limit in a row (SEC-03). |
| **FAC-12** | Adjuncts' days off next to each other. | **Implemented:** `adjunct_prefer_consecutive_off_days`, soft and off by default. |
| **FAC-13** | Full-time and contractual teachers get two days off in a row (Saturday and Sunday touch). | **Implemented:** `faculty_consecutive_off_days`, hard and on by default. Decided by employment type, never by name. Chosen days are kept; otherwise the solver picks the pair. |
| **RM-10, RM-11** | Rooms closed to a batch; rooms a teacher asked for. | **Implemented:** `timetable_rooms.excluded_batches_theory/_lab` and `timetable_faculty.required_rooms_theory/_lab`, both hard and applied in the shared `eligible_rooms`. |
| **CRS-07, CRS-08, RM-09** | Labs of a double-class theory, classes per week by course, fixed rooms. | **Implemented:** `catalog_courses.lab_layout`, `default_weekly_sessions`, `fixed_rooms`. Blank means automatic. |
| **GOV-02, ING-01** (R16, D6, CD1) | Full UI configurability, immutable `CD1` provenance, structured `D6` outcomes without silent relaxation. | **Implemented:** `CourseDistribution` ledger + persistent `timetable_distribution_boards`, Gate C `PolicySnapshot` & preflight, durable `solver_jobs`, structured `outcome` (`OPTIMAL`, `FEASIBLE`, `INFEASIBLE`, `TIME_LIMIT_EXHAUSTED`, `UNKNOWN`, `INPUT_ERROR`), `conflicts[]` with `suggested_route`, and `soft_metrics`. |

### 3.1 Committee Solver, Rooms and Resume

`solver.uses_committee_solver` picks `committee_solver` when the policy sets any committee rule, or a course has a fixed room, a section has days to avoid, or a teacher has a personal daily maximum. Other configurations keep the original solver.

1. **Day plan.** Decides how many classes of each course fall on each day, under every weekly rule and each day's room capacity.
2. **Days.** Places each day's classes into exact times and rooms. Rooms that are alike for that day (hours, allowed courses, size) form one class; counting per class, with back-to-back classes choosing theirs explicitly, guarantees that a real room exists for every class.
3. **Mend.** If a day cannot work, only that day and one or two others are planned again.
4. **Polish.** The remaining time makes each day more compact.

**Seats** (`RM-08`). With a room size and a student count, a class only gets a room that fits. A joint theory class without a count uses the gallery, unless the gallery is too full or that makes the routine impossible. A lab group larger than every lab uses the largest one, and the Ready check reports it.

**Online classes** are off by default. When on, the solver first proves which classes no room can take, then moves only those, GED courses first. Labs are never online.

**Resume.** The workbook, settings and state after each finished step are saved in `public.solver_job_inputs`. On startup the engine continues interrupted jobs. A lease stops two processes from working on one job. The row is deleted when the routine is done.

**Requires** migration `20261217000000_routine_committee_rules.sql`. Until it is applied, jobs run but cannot survive a restart, and the web keeps the new controls disabled.

---

## 4. React Web Engine Client, Polling Resilience & Publication Pipeline

`[VERIFIED: Repo Source]` (`apps/web/src/features/routine/services/timetableEngineService.ts`, `validationGate.ts`, `workbookFacultyScanner.ts`, `workbookCourseScanner.ts`)

> Legacy Flutter Web (`web/`) and `lib/features/admin/` (`timetable_engine_service.dart`, `routine_workbook_parser.dart`) are **pruned**. React Web (`apps/web/`) is the sole client calling `/api/timetable/*`.

- **Preflight Scanners:** `workbookFacultyScanner.ts` + `ImportMissingFacultyModal.tsx` (detects missing/inactive faculty while excluding red/strikethrough & non-timetabled project rows) and `workbookCourseScanner.ts` + `CourseRoomPoolReviewModal.tsx` (mirrors 3-tier 5-pool classification and persists `catalog_courses` overrides).
- **Scaled Polling & Live Telemetry:** `RulerSlider` spans `60–3600s` (default `UI_DEFAULT_SOLVE_TIME_LIMIT_S = 600`; engine max `3600s`). `runResilientJobPolling` scales `effectiveMaxPolls = max(600, ceil((timeLimitS + 300) * 1000 / 2000))` (20 minutes at least, about 65 at the longest limit), backs off `+4s` on `429`, rides out ~58s of transient errors (`TRANSIENT_POLL_BACKOFF_MS`) with proactive JWT refresh, reconnects across reloads via `readSessionJobId`, and renders live `progress_detail` in `SolverExecutionConduit.tsx`.
- **Pre-Publish Gate & Archiving Publication:** `validationGate.ts` checks all blocking validation counters, rehearsal-profile locks (`runWasPrivatePreview`), baseline config presence, and co-teacher blockers (automatically lifted when `coTeacherStorageLive` is true). `HoldToConfirmButton` (`800ms`) runs `publishRoutinePipeline`: (1) upload `.xlsx` to Storage `timetables`, (2) call 12-param archiving `publish_routine(...)`, (3) record `timetable_runs` + optional `notifications` broadcast (`type: "university"`). Archive v2b (`RoutineArchiveTab.tsx`) previews `.xlsx` in 2D via `parseRenderedWorkbook` and executes 1-click rollback via `restore_routine_version(...)`.
