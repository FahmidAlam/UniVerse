# UniVerse Project Structure & File Index

Complete architectural index of folders and files in the **UniVerse (`universe_v1`)** repository, verified directly against the live workspace.

---

## High-Level Repository Architecture

| Directory / File | Description & Usage |
|---|---|
| `.agents/skills/` | 17 active UniVerse project skills (+ 5 role references under `universe-implementation/references/`) governing security, backend evolution, CI, canonical rule-registry governance, React Web Theme v3, Flutter Obsidian Orbit, and policy correlation (plus optional third-party `design-taste-frontend`). |
| `.claude/` | Claude Code local command allowlist configuration (`settings.json`, `settings.local.json`). |
| `.github/workflows/` | 5-job CI pipeline (`validate.yml`) and 3-day `sb_publishable_`-compatible keep-alive (`supabase_keep_alive.yml`). |
| `android/` | Android native runner (`com.example.universe`), Gradle build scripts, FCM config, cleartext restrictions, and deep-link intent filters. |
| `apps/web/` | Standalone React 19 + TypeScript + Vite web application (Administrator Operations Console, Public Institutional Entry `/`, and Student/Teacher mobile-app guidance `/access-required`) under **UniVerse Academic Ledger** Theme v3. |
| `assets/icon/` | Application launcher icon assets (`app_icon.png`, `app_icon_foreground.png`). |
| `docs/` | Living architecture specs, 5-file Backend Reference Pack (`docs/backend/`), deployment/SQL promotion runbooks (`docs/deployment/`), Master Plan (`docs/implementation/`), committee policy baselines (`docs/timetable-audit-2026-10-20/`), visual review galleries (`docs/screenshots/`), and excluded historical archive (`docs/archive/`). |
| `engine/` | Python 3.12.7 FastAPI v2.0.0 + Google OR-Tools CP-SAT timetable solver, OOXML parsers, Excel renderer, durable job store, security guards, tools, and 36-file `pytest` suite. |
| `ios/` | iOS native runner and Xcode project (URL schemes `io.supabase.universe` & `com.example.universe` preserved for continuous compatibility; active net-new iOS feature expansion deferred). |
| `lib/` | Flutter Mobile application (139 Dart files; Student & Teacher features + `AdminWebNoticeScreen`). Legacy `web/` and `lib/features/admin/` are pruned. |
| `linux/` / `macos/` | Default unmodified Flutter desktop runner scaffolds (`windows/` does not exist). |
| `supabase/` | 27 SQL migrations (42 `public.*` tables), 16 reconciliation & rollback scripts, 15 SQL/pgTAP/RLS verification scripts, 8 seed scripts (incl. Spring 2027), `diagnostics.sql`, and 2 Deno Edge Functions (`invite-admin`, `send-push`). |
| `test/` | 18 Flutter Dart unit, widget, auth, contrast, motion, and parity test suites + shared `fixtures/academic_catalog_v1.json`. |
| `tool/` | Python/JS/PowerShell verification harnesses (`task1_local_checks.py`, `storage_api_probe.py`, `task1_invite_checks.py`), solver rehearsal scripts, diagram generators, and `tool/tests/` (4 test suites). |
| `AGENTS.md` | Authoritative operating rules, platform baseline, and skill-routing table for **Codex** and **Antigravity**. |
| `CLAUDE.md` | Authoritative operating rules, architecture contracts, verification commands, and skill-routing table for **Claude Code**. |
| `DATABASE_AND_ROUTINE_SYSTEM_ARCHITECTURE.md` | Executive summary and index pointing to the authoritative `docs/backend/01`–`05` reference pack. |
| `PROJECT_STRUCTURE.md` | Complete repository structure and subsystem index (this document). |
| `README.md` | Project overview, separated client architecture, local setup, and verification commands. |
| `analysis_options.yaml` | Dart static analysis & `flutter_lints` configuration. |
| `dart_defines.example.json` | Non-secret template for Flutter `--dart-define-from-file` configuration. |
| `pubspec.yaml` | Flutter Mobile package manifest (`supabase_flutter`, `go_router`, `firebase_core`, `firebase_messaging`, `google_sign_in`, `google_fonts`, etc.). |
| `render.yaml` | Render deployment blueprint for `universe-timetable-engine` (Python 3.12.7, 512 MB memory tuning). |

*(Gitignored local-only folders such as `workbook/`, `engine/routine generation files/`, `new genarated routine/`, `dart_defines.json`, and `apps/web/.env.local` hold private workbooks/credentials and are never committed.)*

---

## Standalone React Web Application (`apps/web/`)

```text
apps/web/
├── .env.example
├── index.html                        # Architectural U-Bridge favicon, IBM Plex + Source Serif 4 fonts, /theme-init.js
├── package.json                      # React 19, Vite 6, Tailwind v4, TanStack Query/Table/Virtual, motion, Recharts v3, Radix, Vitest, Playwright
├── playwright.config.ts              # Zero-network local E2E preview config (port 5174)
├── tsconfig*.json / vite.config.ts / vitest.config.ts
├── public/
│   ├── _headers                      # Cloudflare Pages CSP (script-src 'self'), HSTS, X-Frame-Options, cache headers
│   ├── _redirects                    # SPA fallback (/* /index.html 200)
│   ├── theme-init.js                 # CSP-safe pre-paint Light/Dark/System bootstrap
│   └── images/team/                  # 8 dedicated light & dark monochrome ink portraits (4 team/advisor entries)
├── src/
│   ├── App.tsx                       # Provider stack, PublicRouteGuard, AdminRouteGuard, complete route tree
│   ├── main.tsx                      # React root entrypoint
│   ├── lib/utils.ts                  # cn() class-merging utility
│   ├── components/ui/                # 23 shared Academic Ledger primitives: ActionSwapCascade, AnimatedTabs, AsyncStates, Badge, BentoGauge, Button, ChartContainer, CommandCombobox, CommandPalette, ConfirmDialog, DataLedgerTable, Dialog, DropdownMenu, HoldToConfirmButton, IntersectingRings, MagicCard, MasterDetailShell, RollingNumber, RulerSlider, StatefulButton, StickyDirtyBar, Switch, Tooltip
│   ├── core/
│   │   ├── capabilities/             # capabilityRegistry.ts (14 live capability descriptors + subfeatures)
│   │   ├── hooks/                    # useHorizontalScrollCue.ts, useWorkspaceShortcuts.ts
│   │   └── utils/                    # breakPolicy.ts, clockTime.ts, courseCode.ts, roomIdentity.ts
│   ├── features/
│   │   ├── admin/                    # AdminShell, 10 dashboard/matrix components (incl. DaySlotMatrixPicker, RoomCoverageRing, RoutineDistributionExplorer, ScheduleComparisonCard, ConfiguredInputsPipeline, DashboardCommandHero, DigitPopIn, GovernanceLedgerCard, ThresholdMeter), 12 pages (/admin/dashboard, rooms, faculty, course-assignments, courses, batches, settings, users, broadcast, resources, profile, stub), 12 services
│   │   ├── auth/                     # AuthProvider, oauthCallbackHelpers, PublicAuthLayout, MobileCompanionStrip, LandingPage, LoginPage, ForgotPasswordPage, ResetPasswordPage, AccessRequiredPage
│   │   ├── onboarding/               # 5-act landing components (AcademicBentoGrid, AcademicLedgerPreview, AnimatedBeam, AnnotatedText, BentoChecklist, ChromaticTextReveal, ConvergenceCanvas, EcosystemTopology, InkPortraitEntry, MagicCard, MetallicHeroButton, NumberTicker, RelationalNodeField, TeamColophon), routineFixtures.ts, teamAttribution.ts, specimenStore.ts
│   │   ├── routine/                  # Track 1 Operational Console: AdminRoutinePage, TimetableGridPage, AcademicTimetableMatrix, CommitteeDaySheetView (Landscape A4 print), GenerateRoutineTab, UploadRoutineTab, ManagePublishedTab, RoutineArchiveTab (v2a/v2b rollback), DistributionStudioTab, CourseRoomPoolReviewModal, ImportMissingFacultyModal, SolverExecutionConduit, SolverDiagnosticsPanel, RoutineSlotForm, 10 services (timetableEngineService, buildEngineConfig, distributionXlsxBuilder, routineArchiveService, routineService, validationGate, workbookCourseScanner, workbookFacultyScanner, workbookSemesterScanner, generationProfile), stores
│   │   └── scheduling/               # Track 2 5-Stage Committee Workbench: SchedulingWorkbenchPage, SchedulingWorkbenchHeader, DistributionLedgerStage, PolicyStudioStage, PreflightReadinessStage, RevisionSolveStage, ReviewDiffPublishStage, courseDistributionService, policySnapshotService, schedulingCapabilities (13 probes unlocking Gates A–D), store & preview fixtures
│   ├── services/                     # supabase.ts (PKCE + invite hash bridge), engineHealth.ts (GET /)
│   ├── shared/
│   │   ├── components/               # LedgerMark.tsx (Architectural U-Bridge), EngineHealthBadge.tsx
│   │   ├── hooks/                    # useSafeInView.ts, useSlider.ts
│   │   ├── lib/                      # celebrateMilestone.ts, touch.ts
│   │   ├── motion/                   # tokens.ts (EASE_*, SPRING_*)
│   │   └── theme/                    # ThemeProvider.tsx (WAAPI View Transitions), ThemeSwitcher.tsx
│   └── styles/
│       ├── tokens.css                # 4-layer Carbon-Obsidian Dark + Crisp Daylight Light + 10-step X-Azure OKLCH tokens
│       └── app.css                   # Houdini @property state-tone morphing, View Transitions, forced-colors, Landscape A4 @media print
└── tests/
    ├── unit/                         # 50 Vitest unit, contract, contrast, solver-config, and regression test files
    └── e2e/                          # 8 Playwright E2E specs (phase1a, phase2a, phase2b, phase3, phase4, phase_dark_and_distribution, routine_archive, cohesion)
```

---

## Flutter Mobile Application (`lib/`)

> Legacy Flutter Web (`web/`) and Flutter desktop admin screens (`lib/features/admin/`) were pruned post-cutover. Signed-in mobile admins route to `AdminWebNoticeScreen`.

### Entrypoint & Core (`lib/core/`)
- `lib/main.dart`, `lib/firebase_options.dart` — App bootstrap, PKCE Supabase init, `AppLinks` invitation bridge, Firebase (Android).
- `lib/core/constants/` — `app_constants.dart` (2027 `sb_publishable_...` default, `--dart-define` overrides), `app_enums.dart`.
- `lib/core/models/` — `academic_model.dart`, `admin_catalog_models.dart`, `notification_model.dart` (`B+C` audience split), `profile_model.dart`, `resource_model.dart`, `routine_model.dart` (co-teacher `teacher_codes` & `B+C` matching), `timetable_config_model.dart`, `whitelist_model.dart`.
- `lib/core/platform/` — Conditional platform exports (`auth_callback_cleanup*.dart`, `file_downloader*.dart`).
- `lib/core/router/` — `app_router.dart` (`GoRouter` with role guards & admin→`AdminWebNoticeScreen` redirect), `app_shell.dart`, `route_names.dart`.
- `lib/core/services/` — `push_service.dart` (FCM + `register_device_token` RPC).
- `lib/core/theme/` — `app_colors.dart`, `app_motion.dart`, `app_spacing.dart`, `app_text_styles.dart`, `app_theme.dart` (Obsidian Orbit dark theme).
- `lib/core/utils/` — `clock_time.dart`, `date_utils.dart`, `extensions.dart`, `room_identity.dart`, `safe_change_notifier.dart`, `validators.dart`.

### Features (`lib/features/` — 9 Active Student/Teacher Modules)
- `auth/` — `AuthController`, `AuthService`, `AuthCallbackPolicy`, `InvitationCallbackBridge`, `InvitationCallbackCoordinator`, 15 auth/onboarding screens (including `AdminWebNoticeScreen`), and 7 auth widgets.
- `dashboard/` — `StudentDashboardController`, `StudentDashboardScreen`.
- `find_teacher/` — `FindTeacherController`, `FindTeacherScreen`, `TeacherDetailScreen`, `TeacherLocationService` (`teacher_codes` expansion), `TeacherLocationCard`.
- `notifications/` — `NotificationController`, `NotificationsScreen`, `NotificationService`.
- `profile/` — `ProfileController`, `ProfileScreen`, `ProfileService`, `TeacherR8PreferenceService`.
- `resources/` — `ResourceController`, `ResourcesScreen`, `ResourceService`.
- `rooms/` — `RoomsController`, `RoomsScreen`, `RoomDetailScreen`, `RoomStatusService`, `RoomStatusCard`.
- `routine/` — `RoutineController`, `RoutineScreen`, `RoutineService`.
- `teacher/` — `TeacherDashboardController`, `TeacherDashboardScreen`, `ManageClassesController`, `ManageClassesScreen`, `TeacherService`.

### Shared (`lib/shared/`)
- `lib/shared/utils/` — `nav_utils.dart`, `phosphor_compat.dart`.
- `lib/shared/widgets/` — 43 shared widgets (`U*` Obsidian Orbit primitives, `AppBottomNav`, `AppDrawer`, `RoleDesktopShell`, `WeeklyScheduleView`, `LiveClassCard`, `NextClassCard`, `MessageHeroCard`, `ClassCard`, `DaySelector`, etc.).

---

## Timetable Constraint Engine (`engine/`)

### Core Python Modules (14 files)
- `engine/main.py` — FastAPI v2.0.0 server exposing 8 HTTP routes, CORS, unhandled-500 CORS preservation, startup orphan-job sweep, and `_run_job` worker.
- `engine/auth.py` — Supabase Bearer JWT + `profiles.role == 'admin'` verification, 2027 opaque `sb_secret_...`/`sb_publishable_...` compatibility, `ALLOWED_ORIGINS` parser.
- `engine/security_guards.py` — Zero-trust OOXML upload preflight (`validate_xlsx_upload`), `RateLimiter` (`429`), and `ConcurrencyGuard`.
- `engine/job_store.py` — Durable `public.solver_jobs` + Storage `timetables/solver_jobs/` persistence, heartbeat, stale detection, and startup orphan sweep.
- `engine/domain.py` — Schema-v1 `AcademicCatalog` & Gate C policy dataclasses (`CommitteePolicySnapshot`, `PolicySnapshot`, `FacultyPolicyProfile`, `RoomPolicyProfile`, `CoursePolicyProfile`).
- `engine/distribution.py` — Immutable SHA-256 `SourceWorkbook` & `DistributionDraft`, audited corrections, formula/cached checks (`J`/`L`).
- `engine/ingest.py` — Row-5 `Course Distribution` parser, red-row & non-timetabled project exclusion, split/co-teacher collapsing, credit precedence.
- `engine/room_policy.py` — Room alias resolution, unified 5-pool roles (`general`, `gallery`, `cse_lab`, `ecl_lab`, `physics_lab`), 3-tier dynamic course classification, `theory_slot_mode`, clock/window helpers.
- `engine/preflight.py` — Gate C non-mutating server preflight readiness validator (`validate_policy_readiness`).
- `engine/policy_constraints.py` — `R1`–`R15` & `D1`–`D6` CP-SAT constraint builder, Pigeonhole online lower bound, `D6` infeasibility diagnostics, independent post-solve compliance validator.
- `engine/solver.py` — Adaptive 2-phase CP-SAT online-minimization solver with live `progress_detail` telemetry, 5-pass greedy room allocator, deterministic online pull-in, and `_validate`.
- `engine/render.py` — Dynamic Excel renderer (`CSE_Routine_TEMPLATE.xlsx`, 3-tier semester banner, dynamic period/break layout, uniform Friday `BREAK`, rebuilt day-off sheets).
- `engine/parse_rendered.py` — Phase 3B non-mutating OOXML XML-direct parser (7-day & tabular) with clock-aware Friday Jummah & clash validation.
- `engine/legacy_mapping.py` — Read-only quarantine for legacy rows lacking approved academic mappings.

### Deployment, Config & Tools
- `engine/config.json`, `engine/Procfile`, `engine/runtime.txt` (`python-3.12.7`), `engine/.python-version` (`3.12.7`), `engine/requirements.txt` (`fastapi`, `uvicorn[standard]`, `ortools`, `openpyxl`, `python-multipart`, `httpx`), `engine/requirements-dev.txt` (`-r requirements.txt`, `pytest>=8.0`), `engine/README.md`.
- `engine/templates/CSE_Routine_TEMPLATE.xlsx`, `engine/fixtures/offerings.json`.
- `engine/tools/` — `expand_template.py`, `generate_spring_2027_seed.py`, `make_engine_doc.py`, `seed_config.py`.

### Engine Test Suite (`engine/tests/` — 36 files)
`conftest.py` + 35 pytest modules: `test_api_auth_and_cors.py`, `test_auth.py`, `test_cohesive_scheduling_policies.py`, `test_committee_pdf_test_matrix.py`, `test_course_eligibility_sections.py`, `test_cross_semester_acceptance.py`, `test_cse_readiness.py`, `test_daily_load_bounds.py`, `test_distribution_contract.py`, `test_distribution_generation_boundary.py`, `test_domain.py`, `test_dynamic_render_semester_and_dayoff.py`, `test_e2e_committee_rules_and_invariants.py`, `test_e2e_regression_fixes.py`, `test_eee_pdf_credits_and_lab_pools.py`, `test_eligibility.py`, `test_fixed_sessions.py`, `test_gate_c_policy_and_preflight.py`, `test_ingest.py`, `test_lab_allocation_and_tba.py`, `test_lab_classification_and_r7_floor.py`, `test_legacy_mapping.py`, `test_normalized_domain.py`, `test_parse_rendered.py`, `test_r1_r16_solver_rules.py`, `test_real_distribution.py`, `test_render.py`, `test_render_hygiene.py`, `test_same_day.py`, `test_schedule_external_cohorts.py`, `test_semester_shapes.py`, `test_solver.py`, `test_solver_resilience_and_memory.py`, `test_spring_2027_red_rows_and_credits.py`, `test_stage_5c_hybrid_r7_and_durable_jobs.py`.

---

## Supabase Backend (`supabase/`)

### Database Migrations (`supabase/migrations/` — 27 files → 42 `public.*` Tables)
- **Baseline (`001`–`016`, no `010`):** `001_notification_reads.sql`, `002_drop_profiles_photo_url.sql`, `003_routines_teacher_text.sql`, `004_device_tokens.sql`, `005_register_device_token.sql`, `006_enable_rls_all_tables.sql`, `007_cancellations_schema.sql`, `008_rls_timetable_config.sql`, `009_drop_unused_objects.sql`, `011_timetable_schedule_config.sql`, `012_routine_versions.sql`, `013_faculty_course_eligibility.sql`, `014_publish_routine_safeupdate.sql`, `015_fixed_sessions_per_week.sql`, `016_teacher_whitelist_gate.sql`.
- **Canonical Catalog & Distribution:** `20261022140809_academic_catalog.sql`, `20261106130000_course_distribution_contract.sql`.
- **Hardening, Gate C & Gate D:** `20261122160000_phase_5b_rls_and_storage_hardening.sql`, `20261127120000_stage_5a_gate_c_catalogs_and_policy.sql`, `20261127180000_stage_5c_gate_d_durable_jobs_and_archiving_publish.sql`, `20261127220000_supabase_security_and_parity_hardening.sql`.
- **Committee Matrix, Eligibility & Solver Extensions:** `20261201000000_course_eligibility_section_rules.sql`, `20261202000000_dynamic_friday_jummah_period.sql`, `20261205000000_course_distribution_board_snapshots.sql`, `20261206000000_schedule_external_cohorts_setting.sql`, `20261212000000_allow_theory_in_cse_labs_setting.sql`, `20261215000000_committee_test_config_enhancements.sql`.

### Edge Functions, Seeds, Reconciliation & Tests
- `supabase/functions/invite-admin/` — `index.ts`, `handler.js`, `callback_policy.js`, `handler_test.js`, `callback_policy_test.js`.
- `supabase/functions/send-push/` — `index.ts`, `audience.js` (`B+C` split), `webhook_auth.js`, `audience_cases.js`, `audience_probe.ts`, `audience_test.js`, `webhook_auth_test.js`.
- `supabase/reconciliation/` — Reconstructed baseline (`20261021214512_reconstructed_baseline.sql`, `001`–`005` local test stages), inventory/export helpers, and 8 rollback scripts (`rollback_phase_5b_*` through `rollback_20261215000000_*`).
- `supabase/tests/` — 4 pgTAP suites (`baseline`, `academic_domain`, `course_distribution_contract`, `course_distribution_authorization`), reconciliation/replay checks, and 4 rollback-safe SQL Editor verification scripts (`phase_5b`, `stage_5a_gate_c`, `stage_5c_gate_d`, `supabase_security_and_parity`).
- `supabase/seed/` — 9 SQL scripts including `reset_and_seed_spring_2027.sql`, `seed_spring_2027_sections.sql`, `seed_spring_2027_committee_rules.sql` and `cleanup_legacy_teachers_spring_2027.sql`.
- `supabase/diagnostics.sql` — Read-only JSONB database introspection query.

---

## Flutter Mobile Automated Test Suite (`test/` — 18 files + 1 fixture)

`academic_model_test.dart`, `auth_callback_policy_test.dart`, `auth_invitation_bridge_test.dart`, `auth_invitation_coordinator_test.dart`, `auth_recovery_remediation_test.dart`, `clock_time_test.dart`, `domain_card_motion_test.dart`, `google_sign_in_flow_test.dart`, `phase35_visual_capture_test.dart` (tagged `visual_capture`), `phase_1_navigation_and_shell_test.dart`, `phase_2_design_system_and_components_test.dart`, `phase_3_onboarding_and_auth_experience_test.dart`, `phase_4_student_teacher_experiences_test.dart`, `phase_6_r1_r16_and_supporting_modules_test.dart`, `phase_c_and_phase4_unslop_7day_test.dart`, `routine_identity_test.dart`, `shared_motion_test.dart`, `stage_5c_mobile_parity_test.dart`, plus `test/fixtures/academic_catalog_v1.json`.

---

## Governance, Skills & Documentation

- **17 Active UniVerse Skills (`.agents/skills/`):** `system-security-and-hardening`, `backend-evolution-and-resilience`, `fullstack-verification-and-ci`, `scheduling-rule-registry-governance`, `react-web-academic-design-system`, `react-web-motion-and-craft`, `react-admin-backend-contracts`, `ui-backend-policy-correlation`, `universe-implementation` (+ 5 role references), `universe-ux-principles`, `universe-visual-design-system`, `flutter-interaction-motion`, `accessibility-performance`, `visual-ui-qa`, `universe-web-landing-storytelling`, `universe-web-dashboard-telemetry`, `universe-web-tactile-interactions`.
- **Documentation (`docs/`):**
  - `docs/backend/` — Authoritative 5-file Backend Architecture Pack (`README.md`, `01`–`05`) + `SUPABASE_AUDIT_DRIFT_REPORT_2026-11-27.md`.
  - `docs/architecture/` — Living `WEB_ARCHITECTURE_DESIGN_BLUEPRINT.md` & `WEB_IMPLEMENTATION_ROADMAP.md`, plus preserved historical Phase 0/extraction baselines (`WEB_PHASE_0_COMPATIBILITY_AND_AUDIT_ADDENDUM.md`, `WEB_SEPARATION_CONTRACT_EXTRACTION.md`, `WEB_SOURCE_VERIFICATION_REPORT.md`).
  - `docs/deployment/` — `CLOUDFLARE_PAGES_AND_CUTOVER_RUNBOOK.md` and `PHASE_4A1_AND_5B_SQL_PROMOTION_RUNBOOK.md`.
  - `docs/implementation/` — `UniVerse_Implementation_Master_Plan_v1_1.md` plus phase verification reports (`final_wave2b_e2e_verification_report_2026-11-27.md`, etc.).
  - `docs/audit/` — `2E_DYNAMIC_REGRESSION_AND_RULE_VERIFICATION_REPORT.md`, `SYSTEM_RULES_EXACT_INVENTORY.md`, `CLAUDE_RULE_HARMONIZATION_E2E_PROMPT.md`.
  - `docs/timetable-audit-2026-10-20/` — Living committee policy specs (`02`, `16`, `18`, and CI-verified `task2-backfill-status.json`).
  - `docs/screenshots/` — Active React Web v3 gallery (`web_theme_v3_x_obsidian_and_print/`) and Flutter mobile visual baselines (`phase_3/`, `phase_7/`).
  - `docs/archive/` — Historical archive excluded from routine agent context.
  - `docs/backend-setup.md` — Active migration chain, SQL verification workflow, and historical Task 1–2 bootstrap reference.
