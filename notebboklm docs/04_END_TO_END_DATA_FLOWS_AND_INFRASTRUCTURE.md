# 04 — End-to-End Data Flows, CI/CD & Infrastructure Topology

**Primary Sources:** `.github/workflows/validate.yml`, `.github/workflows/supabase_keep_alive.yml`, `render.yaml`, `apps/web/public/_headers`, `apps/web/public/_redirects`, `apps/web/public/theme-init.js`, `docs/deployment/CLOUDFLARE_PAGES_AND_CUTOVER_RUNBOOK.md`, `docs/deployment/PHASE_4A1_AND_5B_SQL_PROMOTION_RUNBOOK.md`, `apps/web/src/features/**`, `lib/features/**`, `engine/**`, `supabase/seed/`, `engine/tools/generate_spring_2027_seed.py`.

---

## 1. End-to-End Cross-System Data Flows

`[VERIFIED: Repo Source]`

### Flow 1: Auth, Whitelist Provisioning & Admin Invite Bridge

```mermaid
sequenceDiagram
    autonumber
    participant Admin as Existing Admin<br/>(React Web /admin/users)
    participant InviteFn as Edge Function: invite-admin<br/>(callback_policy.js + handler.js)
    participant GoTrue as Supabase GoTrue Auth<br/>(PKCE + Invite)
    participant DB as Supabase Postgres<br/>(whitelists + profiles + guard_profile_role)
    participant Invitee as Invited Admin / Mobile User

    Admin->>InviteFn: POST /functions/v1/invite-admin<br/>Bearer JWT + {email, name, redirect_to: "${origin}/"}
    InviteFn->>GoTrue: callerClient.auth.getUser() (401 if invalid)
    InviteFn->>DB: Service-Role SELECT role FROM profiles (403 if != 'admin')
    InviteFn->>InviteFn: resolveInvitationCallback(redirect_to, AUTH_WEB_CALLBACK_URLS)<br/>(400 BEFORE any write if unapproved)
    InviteFn->>DB: Service-Role UPSERT public.whitelists (role='admin')
    InviteFn->>GoTrue: admin.inviteUserByEmail(email, { redirectTo })
    GoTrue-->>Invitee: Invite Email -> "${origin}/#access_token=...&type=invite"
    Invitee->>Invitee: extractAndScrubInviteHash() (history.replaceState)<br/>Reject if URL has ?query
    Invitee->>GoTrue: GET /auth/v1/user (verify id, invited_at, email_confirmed_at)<br/>POST /auth/v1/token?grant_type=refresh_token (expires_at > now+60)
    Invitee->>Invitee: setSession() -> 10m passwordRecovery -> /reset-password
    Invitee->>GoTrue: updateUser({ password }) -> signOut() -> signInWithPassword / Google PKCE
    Invitee->>DB: SELECT profiles(id=uid) -> missing -> SELECT whitelists(email, role='admin')
    Invitee->>DB: INSERT profiles(role='admin') -> guard_profile_role() trigger verifies whitelist
    Note over Invitee,DB: Duplicate concurrent insert (23505 / 409) auto-recovers via re-SELECT.<br/>Non-admin roles route to /access-required on Web or Student/Teacher Hub on Mobile.
```

### Flow 2: Live Student/Teacher Routine Read, Lookup & Realtime Cancellations

> **Realtime Publication Invariant `[VERIFIED: Repo Source]`:** `supabase_realtime` publishes **ONLY `public.cancellations`**. Neither `public.routines` nor `public.notifications` is in `supabase_realtime`. React Web intentionally avoids false Realtime listeners and uses TanStack Query invalidation + explicit Refresh.

```mermaid
flowchart LR
    subgraph TeacherMobile ["Flutter Mobile (Teacher)"]
        TCancel["ManageClassesController<br/>cancelClassWithOutcome()"]
    end

    subgraph SupabaseDB ["Supabase Postgres + Realtime"]
        RoutinesTbl[("public.routines<br/>(is_active = true,<br/>teacher_codes text[])")]
        CancelTbl[("public.cancellations<br/>UNIQUE (routine_id, class_date)")]
        NotifTbl[("public.notifications<br/>type = 'class_cancel'")]
        RealtimePub[["supabase_realtime<br/>(cancellations ONLY)"]]
    end

    subgraph StudentMobile ["Flutter Mobile (Student / Campus Lookup)"]
        RoutSvc["RoutineService (_fetchActive paged 250)<br/>matchesStudent: section.split('+')<br/>matchesTeacher: teacherCodes"]
        Lookup["TeacherLocationService & RoomStatusService<br/>Derive occupancy from public.routines (incl. teacher_codes)"]
        CancelBadge["Date-Scoped Cancellation Key<br/>'${routine_id}|YYYY-MM-DD'"]
    end

    TCancel -->|"Step 1: INSERT"| CancelTbl
    TCancel -->|"Step 2: INSERT (partial-fail safe)"| NotifTbl
    CancelTbl --> RealtimePub --> CancelBadge
    RoutinesTbl -->|"SELECT (RLS: authenticated true)"| RoutSvc
    RoutinesTbl -->|"SELECT (zero profiles/timetable_* reads)"| Lookup
    CancelTbl -->|"SELECT class_date >= today"| CancelBadge
```

### Flow 3: Track 1 Preflight, Resilient Solve, Archiving Publication & Rollback

```mermaid
sequenceDiagram
    autonumber
    participant Web as React Web Admin<br/>(/admin/routine?tab=generate | archive)
    participant Supa as Supabase Postgres + Storage<br/>(Config, solver_jobs, timetables, publish_routine)
    participant Engine as Render FastAPI Engine<br/>(main.py + auth.py + solver.py + job_store.py)
    participant Mobile as Flutter Mobile<br/>(RoutineEntry.fromMap)

    Web->>Supa: Parallel SELECT timetable_rooms, timetable_faculty,<br/>timetable_course_eligibility, timetable_settings (id=1), catalog_courses
    Web->>Web: Client OOXML Preflight Scanners:<br/>1) workbookFacultyScanner -> ImportMissingFacultyModal<br/>2) workbookCourseScanner -> CourseRoomPoolReviewModal (5 pools)
    Web->>Engine: POST /api/timetable/generate (Bearer JWT, file, config, time_limit_s=60..1200 default 600)
    Engine->>Supa: Insert durable public.solver_jobs row + 15s heartbeat
    Engine-->>Web: 200 { job_id }
    loop Every 2s (scaled maxPolls up to ~25m; +4s on 429; ~58s transient backoff + JWT refresh)
        Web->>Engine: GET /api/timetable/status/{job_id}
        Engine-->>Web: state, progress, live progress_detail (daytime_utilization_pct, online_current/floor)
    end
    Engine->>Supa: Upload rendered .xlsx -> timetables/solver_jobs/{job_id}.xlsx + update solver_jobs
    Web->>Engine: GET /api/timetable/result/{job_id}
    Engine-->>Web: rows, service_rows, stats, validation, soft_metrics, D6 outcome/conflicts, report
    Web->>Web: Pre-Publish Guards (validationGate.ts):<br/>blockingValidationErrorFor + rehearsal lock + empty-config + coTeacherStorageLive check
    Web->>Engine: GET /api/timetable/download/{job_id} (.xlsx Blob)
    Web->>Supa: Step 1: Storage upload -> timetables/CSE_Routine_<label>_<ts>.xlsx
    Web->>Supa: Step 2: 12-param RPC publish_routine(...) (HoldToConfirmButton 800ms)<br/>Archives outgoing snapshot_rows, marks prior is_active=false (no DELETE), writes teacher_codes[]
    Web->>Supa: Step 3: Best-effort INSERT timetable_runs + optional INSERT notifications (type='university')
    Mobile->>Supa: SELECT routines WHERE is_active = true -> RoutineEntry.fromMap (teacher_codes + B+C)
    Note over Web,Supa: Archive v2b (?tab=archive): 1-click RPC restore_routine_version(version_id, notes)<br/>+ direct Storage download + parse-rendered-workbook 2D preview.
```

### Flow 4: Track 2 Course Distribution Revisions & Live Gates A–D

```mermaid
flowchart TD
    Probe["probeLiveSchedulingCapabilities()<br/>13 bounded SELECT .limit(1) probes across Track 2, Gate C & Gate D<br/>(NO GET /rest/v1/ OpenAPI root; NO nil-UUID RPC calls)"]
    Probe -->|"Tables absent on unpromoted target"| Locked["Graceful Fail-Closed Gate State<br/>(Zero 500s, zero fixture leakage)"]
    Probe -->|"Full 42-table schema live"| GatesAD["Gates A, B, C & D + Extended Catalogs UNLOCKED"]
    GatesAD --> GateAB["Gates A & B: read_course_distribution_revision<br/>+ 8-param append_course_distribution_correction (SQLSTATE 40001)"]
    GatesAD --> GateC["Gate C: read_active_policy_snapshot / save_policy_snapshot<br/>+ POST /api/timetable/validate-policy-readiness + save_validation_report_artifact"]
    GatesAD --> GateD["Gate D: Durable solver_jobs + GET /api/timetable/jobs<br/>+ Diff Review + Archiving publish_routine & restore_routine_version"]
```

### Flow 5: Resource Storage Upload & Campus Broadcast Flow

```mermaid
sequenceDiagram
    autonumber
    participant Staff as Admin (React Web /admin/resources)<br/>or Teacher (Flutter Mobile)
    participant Storage as Supabase Storage<br/>(Bucket: resources <= 50 MiB)
    participant DB as Supabase Postgres<br/>(public.resources / notifications)
    participant Student as Student (Flutter Mobile)

    Staff->>Storage: Upload "${semester}/${epochMs}_${sanitizedFilename}"<br/>(Phase 5B RLS: my_role() IN ('teacher','admin'))
    Storage-->>Staff: Public URL (/storage/v1/object/public/resources/...)
    Staff->>DB: INSERT INTO public.resources + optional INSERT notifications (type='university')
    Student->>DB: SELECT FROM public.resources WHERE semester = X
    Student->>Storage: HTTPS GET public file_url (or external drive_link)
    Note over Staff,Storage: On Delete (deleteResourceWithCleanup):<br/>1) DELETE FROM public.resources -> 2) storage.from('resources').remove([path])
```

---

## 2. CI/CD & Deployment Infrastructure Map

### 2.1 GitHub Actions Workflows (`.github/workflows/`)

`[VERIFIED: Repo Source]` (`.github/workflows/validate.yml`, `.github/workflows/supabase_keep_alive.yml`)

#### A. `.github/workflows/validate.yml` — 5 Parallel Verification Jobs
Triggers: `pull_request`, `push` to `branches: [main]`, `workflow_dispatch` (`permissions: contents: read`, zero repository secrets).

| # | Job ID | Runner / Toolchain | Exact Checks Executed |
| :--- | :--- | :--- | :--- |
| 1 | `academic-domain` | `ubuntu-latest`, Python `3.12` (`timeout: 10m`) | Installs `engine/requirements.txt` + `pytest` + `httpx`; runs `pytest` on `test_domain.py`, `test_normalized_domain.py`, `test_legacy_mapping.py`, and `test_api_auth_and_cors.py`. *(Full 36-file engine suite is run locally before push.)* |
| 2 | `tools-and-functions` | `ubuntu-latest`, Python `3.12` + Deno `v2.5.6` (`timeout: 10m`) | `python -m unittest discover -s tool/tests -v` + Deno tests for `send-push` (`webhook_auth_test.js`, `audience_test.js`) and `invite-admin` (`callback_policy_test.js`, `handler_test.js`). |
| 3 | `local-database` | `ubuntu-latest`, Python `3.12` + isolated `supabase/setup-cli@v1` (`2.121.0`) (`timeout: 30m`) | Runs `python tool/task1_local_checks.py --task2` against a disposable local Docker stack (two fresh public-schema rebuilds, `vector 0.8.2` drift check, pgTAP baseline + catalog + distribution contract/auth suites, 795-row checksum check, and `academic_catalog()` Python round-trip). *(CI-only ephemeral container; developers never use Supabase CLI.)* |
| 4 | `web-validate` | `ubuntu-latest`, Node `22` (`timeout: 15m`) | `npm --prefix apps/web ci` → `typecheck` → `test` (50 Vitest suites) → `build` (`VITE_ENABLE_SCHEDULING_PREVIEW_ROUTE="false"`). *(8 Playwright E2E specs run locally via `npm --prefix apps/web run test:e2e`.)* |
| 5 | `flutter-validate` | `ubuntu-latest`, Flutter `3.47.0` stable (`timeout: 20m`) | `flutter pub get` → `flutter analyze` → `flutter test --exclude-tags visual_capture` (18 Dart test files). |

#### B. `.github/workflows/supabase_keep_alive.yml` — Secret-Backed, `sb_`-Safe Free-Tier Ping
- Schedule: `cron: '0 0 */3 * *'` + `workflow_dispatch`.
- Reads `SUPABASE_URL` (`vars.SUPABASE_URL || 'https://yxqyrjyzxitrgkhgauli.supabase.co'`) and `SUPABASE_ANON_KEY` (`secrets.SUPABASE_ANON_KEY`, exiting cleanly if unset). Always sends `apikey`, and attaches `Authorization: Bearer` only when key starts with `eyJ*` (2027 `sb_publishable_` safe). Fails if HTTP status `< 200` or `>= 500`.

### 2.2 Render FastAPI Deployment (`render.yaml`)

- **Service Blueprint (`render.yaml`):** `universe-timetable-engine`, `runtime: python` (`PYTHON_VERSION=3.12.7`), `rootDir: engine`, `plan: free` (`512 MB` RAM), `startCommand: uvicorn main:app --host 0.0.0.0 --port $PORT --workers 1`, `healthCheckPath: /`.
- **Memory & Concurrency Env Vars (`render.yaml`):** `SOLVER_NUM_WORKERS=1`, `SOLVER_WORKERS=1`, `SOLVER_MAX_MEMORY_MB=320`, `SOLVER_LINEARIZATION_LEVEL=0`, `MAX_CONCURRENT_SOLVES=1`.
- **Hosted Auth:** Live Render runs `ENGINE_AUTH_MODE=enforced` (overriding the blueprint's `optional` fallback) with strict `ALLOWED_ORIGINS` pointed at Production Supabase (`yxqyrjyzxitrgkhgauli`). Local Staging (`oqwvxplteqtlrhktsplj`) engine E2E tests run local `uvicorn`.

### 2.3 Cloudflare Pages Dual-Environment Static Architecture (`apps/web/public/`)

- **Environment A (Staging):** `https://universe-bfi.pages.dev` → Staging Supabase (`oqwvxplteqtlrhktsplj`).
- **Environment B (Production):** `https://universe-admin-exi.pages.dev` → Production Supabase (`yxqyrjyzxitrgkhgauli`).
- **Build & Assets:** Root `apps/web`, `npm run build` → `dist`, `NODE_VERSION=22`, `_redirects` (`/* /index.html 200`), external `/theme-init.js` (zero inline scripts), and strict `_headers` CSP (`script-src 'self'`, `connect-src 'self' https://*.supabase.co wss://*.supabase.co https://universe-timetable-engine.onrender.com`, `frame-ancestors 'none'`).

### 2.4 Environment Variable Matrix Across Hosts (Zero Secrets)

| Host / Service | Variable Name | Staging (`universe-bfi.pages.dev`) | Production (`universe-admin-exi.pages.dev`) | Secret? |
| :--- | :--- | :--- | :--- | :--- |
| **Cloudflare Pages** (`apps/web`) | `NODE_VERSION`, `VITE_ENABLE_SCHEDULING_PREVIEW_ROUTE` | `22`, `false` | `22`, `false` | No |
| **Cloudflare Pages** | `VITE_SUPABASE_URL` | `https://oqwvxplteqtlrhktsplj.supabase.co` | `https://yxqyrjyzxitrgkhgauli.supabase.co` | No |
| **Cloudflare Pages** | `VITE_SUPABASE_ANON_KEY` | `<REDACTED>` | `<REDACTED>` | Publishable |
| **Cloudflare Pages** | `VITE_TIMETABLE_BASE_URL` | `https://universe-timetable-engine.onrender.com` *(or local `http://127.0.0.1:8000`)* | `https://universe-timetable-engine.onrender.com` | No |
| **Render** (`engine/`) | `PYTHON_VERSION`, `SOLVER_WORKERS`, `SOLVER_NUM_WORKERS`, `SOLVER_MAX_MEMORY_MB`, `SOLVER_LINEARIZATION_LEVEL`, `MAX_CONCURRENT_SOLVES` | `3.12.7`, `1`, `1`, `320`, `0`, `1` | `3.12.7`, `1`, `1`, `320`, `0`, `1` | No |
| **Render** (`engine/`) | `ENGINE_AUTH_MODE`, `ALLOWED_ORIGINS`, `SUPABASE_URL` | Local `uvicorn` pointed at Staging | `enforced`, exact origins, Prod URL | No |
| **Render** (`engine/`) | `SUPABASE_ANON_KEY`/`PUBLISHABLE_KEY`, `SUPABASE_SERVICE_ROLE_KEY`/`SECRET_KEY` | `<REDACTED>` | `<REDACTED>` | Secret |
| **Supabase Edge** | `AUTH_WEB_CALLBACK_URLS` (`invite-admin`), `PUSH_WEBHOOK_SECRET` & `FCM_SERVICE_ACCOUNT` (`send-push`) | Test slugs only (zero push webhook) | `<REDACTED>` (exact Prod origins + FCM SA) | Secret |
| **Flutter Mobile** | `SUPABASE_URL`, `SUPABASE_ANON_KEY` *(already 2027 `sb_publishable_` default)*, `TIMETABLE_BASE_URL`, `GOOGLE_WEB_CLIENT_ID`, `GEMINI_API_KEY` | Override via `--dart-define-from-file` | Defaults target Prod + Render | Mixed |

---

## 3. Implemented Evolution Milestones & Clean Seed Pipeline

All major Wave 1, Wave 2A, Wave 2B (Stages 5A–5C), and Committee Matrix enhancements are implemented in repository source:

| Milestone | Scope Implemented Across Layers |
| :--- | :--- |
| **Phase 4A-1 & 5B Hardening** (`20261022140809`–`20261122160000`, `20261127220000`) | Canonical catalog, immutable Course Distribution contract, `SET search_path = ''`, `anon` revokes, scoped Storage policies + MIME/size parity, FastAPI `ENGINE_AUTH_MODE=enforced` & OOXML/`429` guards. |
| **Phase 3B & Archive v2a/v2b** (`engine/parse_rendered.py`, `20261127180000`) | Non-mutating OOXML rendered-workbook parser, `/admin/routine?tab=upload`, Archive direct Storage download + 2D preview + 1-click `restore_routine_version()` rollback. |
| **Stage 5A–5C (Gates C & D + Mobile Parity)** (`20261127120000`, `20261127180000`) | `catalog_courses`, `section_policies`, `policy_snapshots`, `validate-policy-readiness`, `solver_jobs` + startup orphan sweep, `routines.teacher_codes text[]`, archiving `publish_routine()`, `send-push` `B+C` split, Flutter `sb_publishable_` default & `teacher_codes` indexing, pruned Flutter Web (`web/`, `lib/features/admin/`). |
| **Committee Rules, 5-Pool Rooms & Cloud Scaling** (`20261201`–`20261215`) | Section-scoped eligibility (`preferred_sections`), dynamic `friday_jummah_period` + Friday minimization, `timetable_distribution_boards`, `schedule_external_cohorts`, `allow_theory_in_cse_labs`, 5-pool unified rooms + tri-semester isolation, hard min-2 & daily load caps (section 2–5/6, faculty 0–4/5), 2-phase online minimization, `DaySlotMatrixPicker` Quick Fill, `600s` default / 20m scaled polling + live `progress_detail`, and `Scheduling Health` (`0–100`) + `ScheduleComparisonCard`. |
| **Spring 2027 Clean Reset/Seed Pipeline** (`engine/tools/generate_spring_2027_seed.py`) | Generates idempotent Staging/Local SQL (`supabase/seed/reset_and_seed_spring_2027.sql` + `seed_spring_2027_eligibility_and_matrix.sql`) from local distribution workbook + committee PDFs with red-row filtering and credit precedence. |
