# Role 5 — Testing & Full-Stack Verification

## Scope

- **5-Job CI Matrix (`.github/workflows/validate.yml`):**
  1. `academic-domain`: `pytest engine/tests/test_domain.py engine/tests/test_normalized_domain.py engine/tests/test_legacy_mapping.py engine/tests/test_api_auth_and_cors.py -q` (note: `test_legacy_mapping.py` depends on `docs/timetable-audit-2026-10-20/task2-backfill-status.json`).
  2. `tools-and-functions`: `python -m unittest discover -s tool/tests -v` + Deno tests for `send-push` (`webhook_auth_test.js`, `audience_test.js`) and `invite-admin` (`callback_policy_test.js`, `handler_test.js`).
  3. `local-database`: GitHub-hosted disposable local Supabase check (`python tool/task1_local_checks.py --task2`).
  4. `web-validate`: `npm --prefix apps/web ci`, `run typecheck`, `test` (Vitest — 50 unit/contract/contrast suites), and `run build` (`dist/_redirects`, `dist/_headers`, `dist/theme-init.js`).
  5. `flutter-validate`: Flutter `3.47.0` `pub get`, `flutter analyze`, and `flutter test --exclude-tags visual_capture` (18 Dart test suites).
- **Local Targeted Suites & Visual Regression:**
  - Full Engine CP-SAT & Committee suite: `.\.venv\Scripts\python.exe -m pytest tests -q` from `engine/` (36 files in `engine/tests/`).
  - React Web E2E: `npm --prefix apps/web run test:e2e` (8 Playwright specs; runtime captures write to gitignored `apps/web/test-results/e2e-screenshots/`, keeping `docs/screenshots/web_theme_v3_x_obsidian_and_print/` clean unless `UPDATE_WEB_GALLERY=1`).
  - Flutter opt-in visual capture: `test/phase35_visual_capture_test.dart` (`docs/screenshots/phase_3/`), tagged `visual_capture`.

## Guardrails

- Distinguish clearly between static analysis, unit/widget tests, mocked Playwright E2E, and live Staging/Production database verification.
- Never use Supabase CLI locally; provide read-only SQL verification queries or `BEGIN ... ROLLBACK` suites (`supabase/tests/*_verification.sql`) for **Supabase Dashboard → SQL Editor** when verifying hosted database state.
- Any CP-SAT solver or policy change must maintain coverage across all core scheduling fixture classes: feasible baseline, infeasible collision (`D6`), time-limit incumbent, `B+C` joint sections & co-teachers, external faculty collisions (`R4`/`R5`), 5-pool rooms + `ECL`/`Physics` windows (`R10`/`R11`) + CSE lab theory overflow + tri-semester isolation, low-credit theory blocks & ML exception (`R13`), break-crossing gate (`R12`/`D5`), batch weekend spread (`R1`/`R2`), Hybrid `R7` off-day resolution & adjunct course bands (`R6`), hard min-2 & daily load caps (section 2–5/6, faculty 0–4/5), dynamic Friday Jummah & Friday minimization, 2-phase online minimization, and red-row / project-row ingest hygiene.
