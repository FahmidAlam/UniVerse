# UniVerse — Backend Architecture & Grounding Reference Pack (`docs/backend/`)

**Scope:** Authoritative, code-verified, zero-secret reference pack covering the entire UniVerse backend (`supabase/`, `engine/`, Firebase/FCM, Google OAuth, Cloudflare Pages, Render, and GitHub Actions CI/CD) across **Standalone React Web (`apps/web/`)** and **Flutter Mobile (`lib/`, Android + continuous iOS compatibility)**.

**Coverage:** Full 42-table / 27-migration PostgreSQL schema (`001`–`016` excluding `010`, plus `20261022140809` through `20261215000000`), RLS & Storage bucket hardening, Gate A–D Committee Scheduling Workbench & durable `public.solver_jobs`, FastAPI v2.0.0 + OR-Tools CP-SAT engine (unified 5-pool rooms, CSE lab theory overflow, tri-semester isolation, full `R1`–`R16`/`D1`–`D6`/`CD1` rules, Hybrid `R7`, daily load bounds, dynamic Friday Jummah & Friday minimization, adaptive 2-phase online minimization, Phase 3B OOXML rendered parser, dynamic Excel rendering), Firebase/FCM `send-push` (with `B+C` joint-section fan-out), 2027 `sb_` API key readiness, and 5-job GitHub Actions CI.

---

## 1. Document Index

| File | Scope & Key Contents |
| :--- | :--- |
| [`01_SUPABASE_DATABASE_AND_SECURITY_ARCHITECTURE.md`](01_SUPABASE_DATABASE_AND_SECURITY_ARCHITECTURE.md) | Complete **42-table** schema across Layer 1 (18 baseline tables), Layer 2 (`20261022140809` 15 catalog tables + `academic_private`), Layer 3 (`20261106130000` 4 distribution tables), Layer 4 (`20261127120000` Gate C `catalog_courses`, `section_policies`, `policy_snapshots`), and Layer 5 (`20261127180000` `solver_jobs`, `20261205000000` `timetable_distribution_boards`) + Dec 2026 column extensions (`20261201`–`20261215`); Mermaid ER diagram; **18 `public.*` + 20 `academic_private.*` functions**; RLS & Storage bucket matrix (`20261122160000` + `20261127220000`); GoTrue PKCE + `invite-admin` & `send-push` Edge Functions. |
| [`02_TIMETABLE_ENGINE_AND_SOLVER_ARCHITECTURE.md`](02_TIMETABLE_ENGINE_AND_SOLVER_ARCHITECTURE.md) | Module-by-module Python 3.12.7 / FastAPI v2.0.0 / OR-Tools CP-SAT architecture (all 14 `engine/*.py` modules); complete 8-endpoint HTTP contract (`GET /`, `/parse-rendered-workbook`, `/validate-policy-readiness`, `/generate`, `/jobs`, `/status/{id}`, `/result/{id}`, `/download/{id}`); `engine/auth.py` 2027 `sb_` key support & `ENGINE_AUTH_MODE=enforced`; OOXML preflight & `429`/concurrency guards; Render 512 MB tuning & durable `job_store.py`; verified **R1–R16 + D1–D6 + CD1** implemented rule matrix; React Web preflight, scaled 20m polling, live `progress_detail` telemetry, and archiving publication. |
| [`03_FIREBASE_PUSH_AND_EXTERNAL_INTEGRATIONS.md`](03_FIREBASE_PUSH_AND_EXTERNAL_INTEGRATIONS.md) | Firebase project metadata (`universe-e1a60`), Flutter `PushService` + `register_device_token` RPC; end-to-end push pipeline (`notifications` → Production `send_push_on_notification` DB webhook → `send-push` Edge Function `PUSH_WEBHOOK_SECRET` + `audience.js` with **`B+C` joint-section split** → FCM HTTP v1 → stale-token pruning); Production vs. Staging webhook isolation; Google OAuth 2.0 & Android/iOS/Web deep-link contracts; 2027 `sb_publishable_...` key readiness already shipped in `lib/core/constants/app_constants.dart`. |
| [`04_END_TO_END_DATA_FLOWS_AND_INFRASTRUCTURE.md`](04_END_TO_END_DATA_FLOWS_AND_INFRASTRUCTURE.md) | 5 cross-system sequence/data flows with Mermaid diagrams (Auth/Invite, Student/Teacher Routine + Realtime Cancellations, Track 1 Preflight/Solve/Archiving Publish/Rollback, Track 2 Revisions & Live Gates A–D, Resource Storage & Broadcast/Push); 5-job `.github/workflows/validate.yml` + `sb_`-safe `supabase_keep_alive.yml`; Render 512 MB blueprint (`render.yaml`); Cloudflare Pages Env A (`https://universe-bfi.pages.dev`) / Env B (`https://universe-admin-exi.pages.dev`) (`_redirects`, `_headers` CSP); and implemented Backend Change & Seed Pipeline Matrix. |
| [`05_FRONTEND_BACKEND_INTEGRATION_MATRIX.md`](05_FRONTEND_BACKEND_INTEGRATION_MATRIX.md) | Route-by-route **React Web (`apps/web/`)** (including Dashboard 5-lens + Scheduling Health + Comparison, Routine Operations Generate/Upload/Manage/Archive v2b rollback, Track 2 Gates A–D Workbench, Persistent Distribution Board & `DaySlotMatrixPicker`, Courses/Batches live CRUD) and flow-by-flow **Flutter Mobile (`lib/`)** backend wiring matrices (with pruned legacy `web/` & `lib/features/admin/` boundary); accurate cross-client serialization guardrails (`HH:MM:SS`, `teacher_codes[]`, `B+C`, `notifications.type` 6-value enum, `cancellations.class_date`). |

> **Root Executive Summary:** [`../../DATABASE_AND_ROUTINE_SYSTEM_ARCHITECTURE.md`](../../DATABASE_AND_ROUTINE_SYSTEM_ARCHITECTURE.md) provides a high-level overview and index pointing to these 5 authoritative files.

---

## 2. Evidence Classification Legend

Factual claims across this pack distinguish between repository source truth and external dashboard configuration:

| Tag | Meaning & Verification Boundary |
| :--- | :--- |
| `[VERIFIED: Repo Source]` | Directly verified in repository SQL migrations, Python modules, TypeScript/Dart services, workflow YAML, or Android/iOS manifests (citing exact file paths). |
| `[VERIFIED: Live Probe]` | Observed via read-only Supabase metadata/policy queries or live `GET https://universe-timetable-engine.onrender.com/` health checks (hosted promotion state of newer migrations must always be confirmed per target project via `supabase/diagnostics.sql`). |
| `[UNVERIFIED: External Dashboard]` | Secret values and external console settings outside Git (`AUTH_WEB_CALLBACK_URLS`, `PUSH_WEBHOOK_SECRET`, `FCM_SERVICE_ACCOUNT`, `SUPABASE_SERVICE_ROLE_KEY`, `ALLOWED_ORIGINS`, Firebase Console APNs/SHA-1, Google Cloud Console OAuth URIs, Cloudflare Pages env bindings). |

---

## 3. Zero-Secret & Zero-PII Guarantee

- **Zero Secrets:** Every API key, Supabase anon/publishable key, service-role/secret key, webhook secret (`PUSH_WEBHOOK_SECRET`), Firebase `apiKey`, and Google Cloud private key (`FCM_SERVICE_ACCOUNT`) is redacted as `<REDACTED>`. Only non-secret identifiers (Supabase project refs `yxqyrjyzxitrgkhgauli` and `oqwvxplteqtlrhktsplj`, Firebase project ID `universe-e1a60`, bucket IDs, public hostnames, and environment variable *names*) are recorded.
- **Zero PII:** Zero personal emails, student IDs, personal phone numbers, password hashes, or FCM device tokens from Production, Staging, or gitignored `.xlsx` workbooks appear anywhere in `docs/backend/`.
