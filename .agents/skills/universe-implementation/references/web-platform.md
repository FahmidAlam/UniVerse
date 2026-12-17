# Role 1 — Web Platform, Cloudflare Deployment & Pruned Flutter Web Boundary

## Cross-Referenced Mandatory Skills

Load [`system-security-and-hardening`](../../system-security-and-hardening/SKILL.md) (PKCE/invite-bridge isolation, `_headers` CSP, `ALLOWED_ORIGINS`, secret/PII hygiene) and [`backend-evolution-and-resilience`](../../backend-evolution-and-resilience/SKILL.md) (4-layer compatibility, direct Supabase Storage downloads, bounded queries) alongside the React Web design/contract skills when modifying `apps/web/`.

## Scope

- **Standalone React Web (`apps/web/`):** React 19 + TypeScript + Vite Admin Operations Console (`/admin/*`), Public Institutional Entry (`/`), auth flows (`/login`, `/forgot-password`, `/reset-password`, `/access-required`), and `public/` assets (`_headers` CSP, `_redirects` SPA fallback, `theme-init.js` anti-FOUC Light/Dark/System bootstrap, `images/team/` light & dark portraits).
- **Cloudflare Pages Deployment (`docs/deployment/CLOUDFLARE_PAGES_AND_CUTOVER_RUNBOOK.md`):**
  - **Environment B (Production — LIVE):** `https://universe-admin-exi.pages.dev`, bound to Production Supabase (`yxqyrjyzxitrgkhgauli`) + Render engine (`https://universe-timetable-engine.onrender.com`, `ENGINE_AUTH_MODE=enforced`, strict `ALLOWED_ORIGINS`).
  - **Environment A (Staging — LIVE):** `https://universe-bfi.pages.dev`, bound to Staging Supabase (`oqwvxplteqtlrhktsplj`); local Staging engine tests use local `uvicorn` because shared Render enforces Production JWTs.
  - **Repository Schema Scope:** 42 `public.*` tables across 29 migrations (`001`–`016` excluding `010`, plus `20261022140809` through `20261218000000`). Services gracefully degrade optional post-baseline columns when targeting unpromoted environments.
- **Pruned Flutter Web Boundary (`web/`, `lib/features/admin/`):** Legacy Flutter Web (`web/`) and Flutter desktop admin screens (`lib/features/admin/`, including Dart `RoutineWorkbookParser` and `TimetableEngineService`) are **pruned**. Signed-in administrators opening Flutter mobile route exclusively to `AdminWebNoticeScreen` (`lib/features/auth/screens/admin_web_notice_screen.dart`), pointing to `https://universe-admin-exi.pages.dev`.

## Role-Specific Guardrails

- Load [`react-web-academic-design-system`](../../react-web-academic-design-system/SKILL.md), [`react-web-motion-and-craft`](../../react-web-motion-and-craft/SKILL.md), and [`react-admin-backend-contracts`](../../react-admin-backend-contracts/SKILL.md) as appropriate before modifying `apps/web/`.
- Never implement web or admin features in Flutter (`lib/`), and never run `flutter build web`; all browser and admin operations belong exclusively in `apps/web/`.
- Continuously preserve Flutter Mobile (`lib/`) Android and iOS compatibility (`com.example.universe://login-callback/`, `com.example.universe://reset-callback/`, `io.supabase.universe`, shared Supabase contracts).
