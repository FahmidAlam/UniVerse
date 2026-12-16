# Role 3 — Scheduling & CP-SAT Engine

## Scope

- **Deterministic Normalization & Data Hygiene (`engine/distribution.py`, `engine/domain.py`, `engine/ingest.py`):** Parse row-5 `Course Distribution` headers, filter hidden/red-highlighted/strikethrough rows and non-timetabled project/thesis rows, collapse split-teacher rows, preserve `B+C` joint sections and co-teacher arrays, validate formula + cached provenance on columns `J` and `L`, and honor credit/session precedence + `schedule_external_cohorts`.
- **API Auth, Security Guards & Phase 3B Parser (`engine/main.py`, `engine/auth.py`, `engine/security_guards.py`, `engine/parse_rendered.py`, `engine/preflight.py`, `render.yaml`):**
  - Dual-client Supabase Bearer JWT + `profiles.role == 'admin'` verification (`ENGINE_AUTH_MODE=enforced` in Production) supporting both legacy `eyJ...` and 2027 opaque `sb_publishable_...`/`sb_secret_...` keys, plus exact-origin `ALLOWED_ORIGINS` CORS (`GET /` remains public for health checks).
  - Zero-trust OOXML upload preflight (`validate_xlsx_upload`: ≤ 15 MiB compressed, ≤ 100 MiB uncompressed, ≤ 2000 entries, ≤ 100 sheets, ZIP-bomb ratio bound, macro/encrypted/ActiveX/executable rejection), sliding-window per-caller `RateLimiter` (`429` + `Retry-After`), and `ConcurrencyGuard` (`MAX_CONCURRENT_SOLVES=1` on Render 512 MB).
  - Strictly non-mutating `POST /api/timetable/parse-rendered-workbook` (`engine/parse_rendered.py`, OOXML XML-direct, clock-aware Jummah validation) and `POST /api/timetable/validate-policy-readiness` (`engine/preflight.py`, Gate C preflight).
- **Unified 5-Pool Room Policy & Tri-Semester Isolation (`engine/room_policy.py`, `engine/policy_constraints.py`, `engine/solver.py`):**
  - 5 room-pool roles (`general`, `gallery`, `cse_lab`, `ecl_lab`, `physics_lab`, plus `other`) with dynamic 3-tier course classification (`[pool:theory|gallery|cse_lab|ecl_lab|physics_lab]`, `catalog_courses`, dynamic heuristics) and strict exclusive bindings for `ecl_lab` (`R10`), `physics_lab` (`R11`), and `gallery`-overridden theory.
  - Per-room `booked_slots`, `unavailable_days`, `available_slots`, and `calendar_pool` (`all | bi_semester | tri_semester`) isolating tri-semester rooms for trimester cohorts across Phase 1 caps and Phase 2 5-pass room allocation.
  - Optional `allow_theory_in_cse_labs` with strict sessional priority and soft spillover penalty (`12`).
- **Full `R1`–`R16` / `D1`–`D6` Modeling, Daily Bounds & 2-Phase Online Minimization (`engine/policy_constraints.py`, `engine/solver.py`, `engine/render.py`):**
  - Section daily bounds: hard min-2 via native CP-SAT domain hole `[0, min..cap]` when reachable, `2–5` target, `6` hard cap, universal `R3` gap integrity.
  - Faculty daily bounds: `0–4` target, `5` hard cap; Hybrid `R7` off-day auto-resolution; `R6` adjunct course bands; `R4` external blocks; `R5` guest/external availability (`strict_whitelist` vs. `open_until_declared`); `R8` `preferred_slots` (`soft`/`strict`) & `avoided_slots`; `R9` SUST compactness.
  - Dynamic `friday_jummah_period` (`1..12` or off) + Friday load minimization (`friday_load_penalty_weight`, default `45`).
  - Adaptive 2-phase 100% daytime exhaustion & last-resort online slot minimization (Pigeonhole lower bound + Phase 1 pure-hard solve + Phase 2 warm-started soft polish + deterministic 0-hop/1-hop post-solve pull-in; labs never online).
  - Dynamic Excel rendering (`engine/render.py`): 3-tier semester label resolution, dynamic period/break column layout, uniform Friday single-column `BREAK`, rebuilt `Student Day Off` / `Teacher Day Off` sheets, and legacy scaffolding stripping.
- **Render 512 MB Tuning, Durability & Live Telemetry (`render.yaml`, `engine/main.py`, `engine/job_store.py`):**
  - `SOLVER_WORKERS=1`, `SOLVER_NUM_WORKERS=1`, `SOLVER_MAX_MEMORY_MB=320`, `SOLVER_LINEARIZATION_LEVEL=0`, `MAX_CONCURRENT_SOLVES=1`; `time_limit_s` default `600.0` (clamped `1.0..1800.0`).
  - Durable Postgres `public.solver_jobs` + Storage `timetables/solver_jobs/{job_id}.xlsx`, heartbeat loop (`15s`), stale-job threshold (`45s`), startup orphan sweep (`mark_orphaned_jobs_on_startup`), live `progress_detail` (`phase`, `label`, `online_floor`, `online_current`, `daytime_utilization_pct`), and structured `D6` outcomes (`OPTIMAL`, `FEASIBLE`, `INFEASIBLE`, `TIME_LIMIT_EXHAUSTED`, `UNKNOWN`, `INPUT_ERROR`).

## Guardrails

- Retain Google OR-Tools CP-SAT. Express mandatory committee rules as hard constraints and preferences (`R8`, `R9` break-side, `R12` lab pairing, overflow spillover, Friday minimization) as tiered soft objectives — never silently drop hard constraints to fake feasibility.
- Preserve key committee decisions from [`18-committee-decisions-and-policy-baseline-2026-11-04.md`](../../../../docs/timetable-audit-2026-10-20/18-committee-decisions-and-policy-baseline-2026-11-04.md) and [`16-committee-traceability-2026-11-04.md`](../../../../docs/timetable-audit-2026-10-20/16-committee-traceability-2026-11-04.md):
  - `D1`: Section consecutive 2-day weekends are independent of faculty off-days; batch days-off spread `<= 1` (`R1`, `R2`).
  - `D2`: Low-credit CSE theory honors `low_credit_cse_theory_consecutive`, per-course `theory_slot_mode`, and the committee Machine Learning (`ML`) consecutive-pair exception (`R13`); sessional break-crossing requires explicit opt-in `allow_sessional_across_break` (`R12`, default `false`).
  - `D3`: Permanent faculty non-off days are attendance days, not mandatory daily teaching constraints (`R7`).
  - `D4`: Adjunct day spans count distinct courses across sections (`R6`); guest availability obeys `guest_pending_availability_mode` / per-faculty `pending_availability_mode` (`R5`).
