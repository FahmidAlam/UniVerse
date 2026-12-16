---
name: fullstack-verification-and-ci
description: Cross-stack testing, fixture equivalence, SQL negative RLS verification, pre-commit secret/drift checks, and 5-job GitHub Actions CI discipline across apps/web/, engine/, supabase/, and lib/. Mandatory before declaring any multi-layer feature, migration, FastAPI endpoint, or CI change complete. Do NOT use for visual screenshot layout critiques alone (use visual-ui-qa).
---

# UniVerse Full-Stack Verification & CI Reliability

Verify every touched layer with deterministic, proportional evidence before concluding work or preparing a commit.

## 1. Targeted Verification Matrix (Run What Matches Touched Layers)

1. **React Web (`apps/web/`):**
   - `npm --prefix apps/web run typecheck` (zero TypeScript errors)
   - `npm --prefix apps/web test` (Vitest unit, contract, solver-config, and WCAG AA token contrast suites)
   - `npm --prefix apps/web run build` (clean `tsc -b && vite build` bundle)
   - `npm --prefix apps/web run test:e2e` (Playwright smoke & responsive checks when routes, auth, or layouts change)
2. **Python Engine (`engine/`):**
   - `.\.venv\Scripts\python.exe -m pytest tests -q` (covers `distribution.py`, `ingest.py`, `room_policy.py`, `policy_constraints.py`, `preflight.py`, `solver.py`, `render.py`, `parse_rendered.py`, `auth.py`, `job_store.py`, `security_guards.py`, and committee rule matrices)
3. **Supabase SQL & Edge Functions (`supabase/`):**
   - Run `python tool/task1_local_checks.py --task2` and `python -m unittest discover -s tool/tests -v` when schema/catalog/reconciliation contracts change (matches CI `local-database` and `tools-and-functions` jobs).
   - Run Deno tests when Edge Functions change:
     - `deno test supabase/functions/send-push/webhook_auth_test.js supabase/functions/send-push/audience_test.js`
     - `deno test supabase/functions/invite-admin/callback_policy_test.js supabase/functions/invite-admin/handler_test.js`
   - After any RLS, function, or Storage migration, run the matching rollback-safe (`BEGIN ... ROLLBACK`) verification scripts in **Supabase Dashboard → SQL Editor**:
     - `supabase/tests/phase_5b_rls_hardening_verification.sql`
     - `supabase/tests/stage_5a_gate_c_rls_verification.sql`
     - `supabase/tests/stage_5c_gate_d_rls_verification.sql`
     - `supabase/tests/supabase_security_and_parity_verification.sql`
4. **Flutter Mobile (`lib/`, `test/`):**
   - `flutter analyze` (zero warnings/errors)
   - `flutter test --exclude-tags visual_capture` (ensures zero regression to Android/iOS Student & Teacher flows, `RoutineEntry` co-teacher/`B+C` parity, and `AdminWebNoticeScreen`)

## 2. Cross-Client Fixture & Contract Parity

- Any change to `ClockTime`, joint-section (`B+C`) splitting, co-teacher `teacher_codes[]`, `AcademicCatalog` schema-v1 (`test/fixtures/academic_catalog_v1.json`), room aliases, or notification audience filtering must stay verified across Dart (`RoutineEntry`, `NotificationItem.matchesAudience`, `academic_model_test.dart`, `stage_5c_mobile_parity_test.dart`), Python (`engine/domain.py`, `engine/parse_rendered.py`, `engine/room_policy.py`), TypeScript (`apps/web/src/core/utils/`), and Deno (`supabase/functions/send-push/audience_test.js`).
- Live capability probes (`apps/web/src/features/scheduling/services/schedulingCapabilities.ts`) must be verified for both **unlocked** (full 42-table / Gate A–D schema) and **fail-closed / partial-schema** targets without emitting `401` or `500` console errors.

## 3. Pre-Commit Hygiene & CI Discipline

1. **5-Job GitHub Actions Parity (`.github/workflows/validate.yml`):**
   - Keep all 5 jobs green on every PR: `academic-domain`, `tools-and-functions`, `local-database`, `web-validate`, and `flutter-validate`.
   - Maintain `.github/workflows/supabase_keep_alive.yml` compatibility with opaque 2027 `sb_publishable_...` keys.
2. **Secret & Artifact Leak Check:**
   - Run `git status --short` and `git diff --check` before handoff.
   - Confirm `apps/web/.env.local`, `dart_defines.json`, `project_structure*.txt`, and raw `.xlsx` workbooks (`engine/routine generation files/*.xlsx`, `workbook/*.xlsx`) remain gitignored and zero secrets appear in YAML or source files.
