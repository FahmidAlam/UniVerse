# UniVerse Timetable Engine (`Engine v2.0.0`)

Python 3.12.7 · FastAPI · Google OR-Tools CP-SAT · `openpyxl` · `httpx`

**Authoritative References:**
- **Detailed Backend Architecture:** [`../docs/backend/02_TIMETABLE_ENGINE_AND_SOLVER_ARCHITECTURE.md`](../docs/backend/02_TIMETABLE_ENGINE_AND_SOLVER_ARCHITECTURE.md)
- **Committee Policy Baseline (`R1`–`R16`, `D1`–`D6`, `CD1`):** [`../docs/timetable-audit-2026-10-20/18-committee-decisions-and-policy-baseline-2026-11-04.md`](../docs/timetable-audit-2026-10-20/18-committee-decisions-and-policy-baseline-2026-11-04.md) & [`16-committee-traceability-2026-11-04.md`](../docs/timetable-audit-2026-10-20/16-committee-traceability-2026-11-04.md)
- **Platform Master Plan:** [`../docs/implementation/UniVerse_Implementation_Master_Plan_v1_1.md`](../docs/implementation/UniVerse_Implementation_Master_Plan_v1_1.md)

---

## 1. Module Architecture (`engine/*.py`)

| Module | Responsibility |
|---|---|
| `main.py` | FastAPI v2.0.0 ASGI service, strict `ALLOWED_ORIGINS` CORS, unhandled-500 CORS header preservation, startup resume of interrupted jobs (`_lifespan`), auth/rate/concurrency guards, and async `_run_job` pipeline worker. |
| `auth.py` | Supabase GoTrue JWT + `public.profiles.role == 'admin'` verification (`ENGINE_AUTH_MODE=optional|enforced`), 60s verification cache, exact-origin `ALLOWED_ORIGINS` parser, and 2027 opaque `sb_secret_...`/`sb_publishable_...` key compatibility. |
| `security_guards.py` | Zero-trust OOXML `.xlsx` upload preflight (`validate_xlsx_upload`: `<= 15 MiB` compressed, `<= 100 MiB` uncompressed, `<= 2000` entries, `<= 100` sheets, ZIP-bomb ratio bound, macro/OLE2/ActiveX/encrypted/executable rejection), sliding-window `RateLimiter` (`429` + `Retry-After`), and `ConcurrencyGuard`. |
| `job_store.py` | Durable PostgreSQL (`public.solver_jobs`) + Supabase Storage (`timetables/solver_jobs/{job_id}.xlsx`) job persistence with bounded in-memory fallback (`_MEMORY_JOBS`, max 12), lightweight status reads (`get_job_status`), heartbeat loop (`15s`), stale-job detection (`45s`), and `mark_orphaned_jobs_on_startup()`. |
| `domain.py` | Schema-v1 `AcademicCatalog` dataclasses + typed Gate C policy models (`CommitteePolicySnapshot`, `PolicySnapshot`, `FacultyPolicyProfile`, `RoomPolicyProfile`, `CoursePolicyProfile`, `SlotWindow`, `SectionWeekendOverride`, `AdjunctDayBandPolicy`). |
| `distribution.py` | Immutable SHA-256 `SourceWorkbook` & `DistributionDraft`, audited `CellCorrection` / `CorrectionRevision` overlays, formula vs. cached-value verification on columns `J`/`L`, and persisted-revision replay boundary. |
| `ingest.py` | Row-5 `Course Distribution` parser, hidden/red-row/strikethrough & non-timetabled project/thesis exclusion, split-teacher collapsing, `B+C` joint-section & co-teacher preservation, credit/session precedence, and `schedule_external_cohorts` handling. |
| `room_policy.py` | Canonical room alias resolver (`room_key` with cycle detection), unified 5-pool room roles (`general`, `gallery`, `cse_lab`, `ecl_lab`, `physics_lab`, plus `other`), dynamic 3-tier course room-pool classification (`[pool:...]` override, catalog metadata, dynamic heuristics), `theory_slot_mode`, and clock/slot-window overlap helpers. |
| `preflight.py` | Gate C strictly non-mutating server preflight policy & catalog readiness validator (`validate_policy_readiness`) covering `R1`–`R15` & `CD1`. |
| `policy_constraints.py` | Full `R1`–`R15` & `D1`–`D6` CP-SAT constraint builder, grid/break topology (`build_grid_topology`), presolve checks, Pigeonhole online lower bound (`compute_theoretical_min_online`), structured `D6` infeasibility diagnostics (`diagnose_infeasibility`), and independent post-solve compliance validator (`validate_policy_compliance`). |
| `solver.py` | Config normalizer, adaptive 2-phase CP-SAT online-minimization solver with live `progress_detail` telemetry, 5-pass greedy concrete room allocator (`_assign_rooms`), deterministic 0-hop/1-hop post-solve online pull-in (`_pull_online_sessions_into_free_daytime_rooms`), and `_validate`. |
| `committee_problem.py` | One description of courses, teachers, sections, rooms and days, shared by the solver, the repair step and the checks. Holds no semester value. |
| `committee_solver.py` | Day-by-day solver for the committee policy. Chooses times and rooms together and saves a checkpoint after each step. |
| `committee_checks.py` | Independent checks of the committee rules on the finished rows. |
| `readiness.py` | The Ready check that runs before solving. Changes nothing. |
| `job_resume.py` | Saved input and checkpoints (`public.solver_job_inputs`), so an interrupted job continues instead of starting over. |
| `rule_registry.py` | The 53 canonical rules and their IDs. |
| `render.py` | Dynamic Excel routine renderer cloning `templates/CSE_Routine_TEMPLATE.xlsx` with 3-tier semester label resolution, dynamic period/break columns, uniform single-column Friday `BREAK`, rebuilt `Student Day Off` & `Teacher Day Off` sheets, and legacy scaffolding stripping. |
| `parse_rendered.py` | Phase 3B strictly non-mutating OOXML XML-direct parser (Leading University 7-day sheets + tabular fallback) with 1:1 `ClockTime` parity and clock-aware Friday Jummah & clash validation. |
| `legacy_mapping.py` | Read-only quarantine (`quarantine_unapproved`) for legacy rows lacking approved academic catalog mappings. |

---

## 2. Implemented Scheduling Rules & Solver Guarantees

- **Unified 5-Pool Rooms, Exclusive Labs & Tri-Semester Isolation:** Separates `general`, `gallery`, `cse_lab`, `ecl_lab` (`R10`), and `physics_lab` (`R11`) with per-room `available_slots`, `booked_slots`, `unavailable_days`, and `calendar_pool` (`all | bi_semester | tri_semester`). Optional `allow_theory_in_cse_labs` enforces strict sessional priority before allowing CSE theory spillover (soft penalty `12`).
- **Section Calendar, Daily Load Bounds & Gap Integrity (`R1`–`R3`, `D1`):** 2 consecutive weekend days per atomic section (`R1`), batch off-day spread `<= 1` (`R2`), universal internal gap integrity (`R3`, counting blocked/Jummah slots honestly), hard min-2 daily classes via native CP-SAT domain hole `[0, min..cap]` when mathematically reachable, `2–5` target, `6` hard daily cap, and edge-anchored packing.
- **Faculty Categories, Daily Caps & Hybrid Off-Days (`R4`–`R9`, `D3`, `D4`):** Supports `permanent`, `adjunct`, `contractual`, and `guest` faculty with `0–4` target / `5` hard daily cap, Hybrid `R7` off-day auto-resolution (`declared`, `partial_hybrid`, `solver_resolved`), `R6` adjunct teaching-day limits (`adjunct_day_limits`), `R4` `external_blocked_slots`, `R5` `available_slots` + `guest_pending_availability_mode` (`strict_whitelist` vs. `open_until_declared`), `R8` `preferred_slots` (filled first; outside only what is proven not to fit; never for a guest or `strict`) & `avoided_slots`, and `R9` `is_sust_adjunct` compactness.
- **Credit Counts, Break-Crossing & Dynamic Friday Jummah (`R12`, `R13`, `R15`, `D2`, `D5`):** Lab credits `1.0cr -> 1/wk`, `1.5cr -> 2/wk`, `2.0cr -> 3/wk` (`R12`, opt-in `allow_sessional_across_break` default `false`); 2-credit theory is 1 slot a week (`classes_per_week`) unless the course is marked as a double class with `theory_slot_mode` (`default | consecutive_pair | single_slot`) (`R13`); dynamic `friday_jummah_period` (`1..12` or off) + soft Friday load minimization (`friday_load_penalty_weight`, default `45`).
- **100% Daytime Exhaustion & Last-Resort Online Minimization:** Labs never enter online periods; Pigeonhole lower bound + adaptive 2-phase lexicographic solve (Phase 1 pure-hard online minimization → Phase 2 warm-started quality polish) + deterministic 0-hop/1-hop post-solve online pull-in.
- **Course Assignments & Non-Numeric Cohorts (`CRS-05`, `CRS-06`):** The distribution alone decides who teaches which section. The engine takes no separate list of allowed, blocked or preferred teachers and never chooses one; a section without a teacher is scheduled as pending. `schedule_external_cohorts`: classes for other departments are left out of the routine (default) or placed only in rooms set aside for them (`room_pool_role = "other"`), never in CSE rooms (`SEC-06`).
- **Committee Rules (`FAC-09`, `FAC-10`, `SEC-07`, `SEC-08`, `CAL-07`, `CRS-07`, `CRS-08`, `RM-09`):** 2 days off for every teacher, adjunct day limits and compact days, class days per week by calendar, days to avoid in order, Friday arrangement, labs of a double-class theory, classes per week and fixed rooms by course. All values come from the settings. Online classes are off unless switched on.
- **Teaching-day and room rules (`SEC-09`, `SEC-10`, `SEC-11`, `FAC-12`, `RM-10`, `RM-11`, and changed `CAL-07`, `FAC-05`, `FAC-07`):** a section's empty slots are limited as a daily total (`section_max_total_gaps`) and in a row (`max_section_internal_gap`); a two-class day is never only the last two daytime slots; Friday classes are all before or all after the saved Jummah slot; a teaching day has at least `faculty_min_classes_per_day` classes, with booked slots counted when `count_booked_in_daily_load` is on; `section_policies.required_off_days` are never used; rooms can be closed to a batch (`excluded_batches_theory`, `excluded_batches_lab`) and teachers can have rooms of their own choice (`required_rooms_theory`, `required_rooms_lab`). With `faculty_consecutive_off_days` on, every full-time and contractual teacher gets two days off in a row (`FAC-13`). An empty setting adds nothing to the problem.
- **One verdict:** `committee_checks.py` judges every finished routine from its rows, apart from the solver. `routine_check.py` gives uploaded and hand-edited routines the same check. A generated routine that fails it ends as `RULE_CHECK_FAILED` and no workbook is stored.
- **Settings are required:** `/generate` fails with a clear message when no `config` is sent. `config.json` is sample data for tests only.
- **Structured `D6` Outcomes:** Never silently relaxes hard rules. Emits explicit `outcome` (`OPTIMAL`, `FEASIBLE`, `INFEASIBLE`, `TIME_LIMIT_EXHAUSTED`, `UNKNOWN`, `INPUT_ERROR`), `proven_infeasible`, structured `conflicts[]` with `suggested_route`, and `soft_metrics`.

---

## 3. HTTP API Contract (`engine/main.py`)

All `/api/timetable/*` routes require `Authorization: Bearer <supabase_access_token>` (`profiles.role == 'admin'` when `ENGINE_AUTH_MODE=enforced`) and exact-origin CORS via `ALLOWED_ORIGINS`.

| Method & Path | Guard / Auth | Contract Summary |
|---|---|---|
| `GET /` | Public | Health check: `{"service": "universe-timetable-engine", "version": "2.0.0", "ok": true, "auth_mode": "..."}`. |
| `POST /api/timetable/parse-rendered-workbook` | Admin JWT + `PARSE_RATE_LIMITER` + `validate_xlsx_upload` | Sync OOXML parser for rendered `.xlsx` files (`file`, optional `config`, `subject_titles`, `validation_policy`). Returns `rows`, `service_rows`, `warnings`, `stats`, `validation`, `detected_format`, `sheet_names`, `detected_periods`, `detected_break`, `detected_semester`, `detected_jummah_period`. |
| `POST /api/timetable/validate-policy-readiness` | Admin JWT + `PARSE_RATE_LIMITER` | Sync Gate C preflight validator (JSON body). Returns `ok`, `policy_hash`, `allow_sessional_across_break`, `checks`, `blockers`, `warnings`, `summary`, `rule_coverage` (canonical IDs), `legacy_rule_coverage`. |
| `POST /api/timetable/check` | Admin JWT + `PARSE_RATE_LIMITER` + `validate_xlsx_upload` | The Ready check (`file`, optional `config`). Returns blockers, warnings, notes and weekly room capacity. Changes nothing. |
| `POST /api/timetable/check-routine` | Admin JWT + `PARSE_RATE_LIMITER` | JSON `rows` (as for `/export`) and `config`. Returns `checked`, `ok`, `rules[]` (`key`, `rule_id`, `label`, `count`, `blocking`, `details[].message`) and `unchecked_classes`. Solves and saves nothing. |
| `POST /api/timetable/generate` | Admin JWT + `GENERATE_RATE_LIMITER` + `validate_xlsx_upload` + `SOLVE_CONCURRENCY_GUARD` | Async solve job submission (`file`, optional `config`, `source_contract`, `time_limit_s` default `600.0` clamped `1.0..3600.0`, optional Gate D scope/revision/policy IDs, `semester_label`, `input_fingerprint`). Returns `{"job_id": "<12-hex>", "survives_restart": bool}`. |
| `POST /api/timetable/jobs/{job_id}/resume` | Admin JWT + `GENERATE_RATE_LIMITER` | Continues a failed job from its last finished step, or from the beginning with `start_over=true`. Always uses the saved input. |
| `GET /api/timetable/jobs` | Admin JWT | Lists recent durable jobs from `public.solver_jobs` (`revision_id`, `scheduling_scope_id`, `limit` `1..100`). |
| `GET /api/timetable/status/{job_id}` | Admin JWT | Lightweight status (`state`, `progress`, live `progress_detail`, `resume_count`, `can_resume`, D6 `outcome`/`conflicts`, `workbook_storage_path`, plus `stats`/`validation`/`soft_metrics` on `done`). |
| `GET /api/timetable/result/{job_id}` | Admin JWT | Full solved result (`rows`, `service_rows`, `stats`, `validation`, `soft_metrics`, `outcome`, `conflicts`, `report`, `source_contract`, `has_workbook`). Returns `409` while running. |
| `GET /api/timetable/download/{job_id}` | Admin JWT | Streams rendered `.xlsx` binary (`application/vnd.openxmlformats-officedocument.spreadsheetml.sheet`). |

---

## 4. Runtime Configuration & Render 512 MB Tuning (`render.yaml`)

- **Memory & Concurrency:** `SOLVER_NUM_WORKERS=1`, `SOLVER_WORKERS=1`, `SOLVER_MAX_MEMORY_MB=320`, `SOLVER_LINEARIZATION_LEVEL=0`, `MAX_CONCURRENT_SOLVES=1`, `--workers 1` in `uvicorn` start command.
- **Auth & CORS:** `ENGINE_AUTH_MODE=enforced` (in live Render env; `optional` fallback only when unset, e.g. local dev), `ALLOWED_ORIGINS` (comma-separated exact origins), `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` (or `SUPABASE_SECRET_KEY`), `SUPABASE_ANON_KEY` (or `SUPABASE_PUBLISHABLE_KEY`).
- **Rate Limits & Durability:** `RATE_LIMIT_WINDOW_S=60`, `RATE_LIMIT_GENERATE_MAX=10`, `RATE_LIMIT_PARSE_MAX=30`, `SOLVER_HEARTBEAT_INTERVAL_S=15.0`, `STALE_JOB_TIMEOUT_S=45.0`, `JOB_STORE_TIMEOUT_S=15.0`.

---

## 5. Local Run & Verification

Deployment files target **Python 3.12.7** (`runtime.txt`, `.python-version`, `render.yaml`).

```powershell
Set-Location engine
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements-dev.txt
.\.venv\Scripts\python.exe -m uvicorn main:app --reload --port 8000
.\.venv\Scripts\python.exe -m pytest tests -q
```

- **Test Suite (`engine/tests/`):** 42 files (`conftest.py`, 2 shared helpers and 39 `test_*.py` suites) covering domain/catalog parity, distribution contracts, ingest hygiene, 5-pool rooms, solver rules, rule-registry parity, daily load bounds, Hybrid `R7`, durable jobs, Phase 3B rendered parser, dynamic Excel rendering, API auth/CORS, security guards, and Spring 2027 / committee PDF test matrices.
- **Engine Utilities (`engine/tools/`):** `expand_template.py`, `seed_config.py`, `generate_spring_2027_seed.py`, `make_engine_doc.py`, and `sync_rule_registry.py` (run after editing `rule_registry.py`; `--check` only verifies). Never run `seed_config.py` or `generate_spring_2027_seed.py` during read-only inspection (they regenerate seed/config files from local workbooks).
