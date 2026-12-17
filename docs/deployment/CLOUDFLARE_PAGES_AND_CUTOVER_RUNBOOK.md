# UniVerse — Cloudflare Pages & Dual-Environment Deployment Runbook

> **Scope:** Deployment and environment configuration for standalone React Web (`apps/web/`) on Cloudflare Pages, coordinated with Render FastAPI (`engine/`) and Supabase Auth / Edge Functions (`invite-admin`, `send-push`).
> **Governance:** Zero Supabase CLI is used or required. All Supabase database & Auth settings are managed via **Supabase Dashboard**. Legacy Flutter Web (`web/`, `lib/features/admin/`) has been pruned.

---

## 1. Build & Static Asset Contract (`apps/web/`)

Cloudflare Pages deploys directly from `apps/web/dist/` with:
- **Root directory:** `apps/web`
- **Build command:** `npm run build`
- **Output directory:** `dist`
- **Node.js version:** `22` (`NODE_VERSION=22`)

Static files automatically copied from `apps/web/public/` into `apps/web/dist/`:
- `_redirects`: `/* /index.html 200` (SPA client-side routing fallback).
- `_headers`: Security headers (`X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `Permissions-Policy`, `Strict-Transport-Security`, strict `Content-Security-Policy` with `script-src 'self'` via external `/theme-init.js`), plus `immutable` caching for `/assets/*` and `no-cache` for `/index.html`.
- `theme-init.js`: External pre-paint Light/Dark/System theme initializer.
- `images/team/`: Dedicated light and dark portraits for the public `/` colophon.

---

## 2. Environment A — Staging / Continuous Review (`https://universe-bfi.pages.dev`)

Dedicated persistent Cloudflare Pages Staging project bound to **Staging Supabase (`oqwvxplteqtlrhktsplj`)** (isolated project with zero outbound `send_push_on_notification` webhook).

### 2.1 Cloudflare Pages Environment Variables (Environment A)

| Variable | Value |
|---|---|
| `NODE_VERSION` | `22` |
| `VITE_SUPABASE_URL` | `https://oqwvxplteqtlrhktsplj.supabase.co` |
| `VITE_SUPABASE_ANON_KEY` | `<staging_supabase_publishable_or_anon_key>` |
| `VITE_TIMETABLE_BASE_URL` | `https://universe-timetable-engine.onrender.com` *(for local Staging E2E against FastAPI, run local `uvicorn` at `http://127.0.0.1:8000`)* |
| `VITE_ENABLE_SCHEDULING_PREVIEW_ROUTE` | `false` |

### 2.2 Staging Supabase Auth Redirect URLs (`oqwvxplteqtlrhktsplj`)
In **Supabase Dashboard (`oqwvxplteqtlrhktsplj`) → Authentication → URL Configuration → Redirect URLs**, maintain exact trailing-slash root URLs (zero wildcards — React sends `${window.location.origin}/` for Google OAuth, password recovery, and `invite-admin`):
- `https://universe-bfi.pages.dev/`
- `http://localhost:5173/`

If `invite-admin` is deployed to Staging, set `AUTH_WEB_CALLBACK_URLS`:
- `https://universe-bfi.pages.dev/,http://localhost:5173/`

---

## 3. Environment B — Production (`https://universe-admin-exi.pages.dev`)

Live production Cloudflare Pages project bound to **Production Supabase (`yxqyrjyzxitrgkhgauli`)** and **Render FastAPI (`https://universe-timetable-engine.onrender.com`)**.

### 3.1 Cloudflare Pages Environment Variables (Environment B)

| Variable | Value |
|---|---|
| `NODE_VERSION` | `22` |
| `VITE_SUPABASE_URL` | `https://yxqyrjyzxitrgkhgauli.supabase.co` |
| `VITE_SUPABASE_ANON_KEY` | `<production_supabase_publishable_or_anon_key>` |
| `VITE_TIMETABLE_BASE_URL` | `https://universe-timetable-engine.onrender.com` |
| `VITE_ENABLE_SCHEDULING_PREVIEW_ROUTE` | `false` |

### 3.2 Production Supabase, Google OAuth & `invite-admin` Checklist
1. **Production Supabase (`yxqyrjyzxitrgkhgauli`) → Authentication → URL Configuration:**
   - Exact trailing-slash root URL: `https://universe-admin-exi.pages.dev/` (alongside mobile deep-link schemes `com.example.universe://login-callback/` & `com.example.universe://reset-callback/`).
2. **Google Cloud Console → OAuth 2.0 Client:**
   - Authorized JavaScript origins include `https://universe-admin-exi.pages.dev` and `https://universe-bfi.pages.dev`; authorized redirect URIs include `https://yxqyrjyzxitrgkhgauli.supabase.co/auth/v1/callback` and `https://oqwvxplteqtlrhktsplj.supabase.co/auth/v1/callback`.
3. **`invite-admin` Edge Function (`AUTH_WEB_CALLBACK_URLS`):**
   - Exact production root callback: `https://universe-admin-exi.pages.dev/`.

---

## 4. Render FastAPI Environment & 512 MB Tuning (`universe-timetable-engine`)

Defined in `render.yaml` (`rootDir: engine`, `PYTHON_VERSION=3.12.7`, `startCommand: uvicorn main:app --host 0.0.0.0 --port $PORT --workers 1`, `healthCheckPath: /`):

| Variable | Live Production Value | Notes |
|---|---|---|
| `ENGINE_AUTH_MODE` | `enforced` | Rejects missing/invalid JWT (`401`) and non-admin callers (`403`); `render.yaml` sets the same value. |
| `ALLOWED_ORIGINS` | `https://universe-admin-exi.pages.dev,https://universe-bfi.pages.dev` | Comma-separated exact origins (no trailing slashes). |
| `SUPABASE_URL` | `https://yxqyrjyzxitrgkhgauli.supabase.co` | Shared Render validates **Production** Supabase JWTs. Run local `uvicorn` pointed at Staging (`oqwvxplteqtlrhktsplj`) for Staging E2E engine tests. |
| `SUPABASE_SERVICE_ROLE_KEY` (or `SUPABASE_SECRET_KEY`) | `<production_secret_key>` *(marked secret)* | Supports both legacy JWT and 2027 opaque `sb_secret_...` keys (`engine/auth.py` + `engine/job_store.py`). |
| `SUPABASE_ANON_KEY` (or `SUPABASE_PUBLISHABLE_KEY`) | `<production_publishable_key>` | Supports both legacy JWT and 2027 opaque `sb_publishable_...` keys. |
| `SOLVER_NUM_WORKERS` / `SOLVER_WORKERS` | `1` / `1` | Single-worker tuning to stay safely within Render's 512 MB free-tier RAM. |
| `SOLVER_MAX_MEMORY_MB` | `320` | Bounds OR-Tools CP-SAT memory ceiling. |
| `SOLVER_LINEARIZATION_LEVEL` | `0` | Minimizes LP relaxation memory footprint. |
| `MAX_CONCURRENT_SOLVES` | `1` | Rejects concurrent second solve with `HTTP 429` + `Retry-After: 15`. |

---

## 5. Post-Deploy Smoke Verification Checklist

1. Hard-refresh `/`, `/login`, `/admin/dashboard`, `/admin/routine`, and `/admin/scheduling` → HTTP `200`, `_headers` CSP active, zero console errors, Light & Dark theme toggle works cleanly.
2. Verify `GET https://universe-timetable-engine.onrender.com/` returns `200` with `"auth_mode": "enforced"`, unauthenticated `POST /api/timetable/generate` returns `401`, and non-admin JWT returns `403`.
3. Verify Admin PKCE Google OAuth, `invite-admin`, `POST /api/timetable/parse-rendered-workbook`, `POST /api/timetable/validate-policy-readiness`, `GET /api/timetable/jobs` (durable `solver_jobs`), and Flutter Mobile (`lib/`) student/teacher routine reads remain green.
