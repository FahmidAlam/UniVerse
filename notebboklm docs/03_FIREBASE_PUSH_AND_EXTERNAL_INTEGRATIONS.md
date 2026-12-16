# 03 — Firebase Push Notifications & External Integrations

**Primary Sources:** `lib/firebase_options.dart`, `android/app/google-services.json`, `android/app/build.gradle.kts`, `android/app/src/main/AndroidManifest.xml`, `ios/Runner/Info.plist`, `lib/main.dart`, `lib/core/constants/app_constants.dart`, `lib/core/services/push_service.dart`, `lib/features/auth/services/auth_service.dart`, `lib/features/auth/services/auth_callback_policy.dart`, `lib/features/auth/services/invitation_callback_bridge.dart`, `lib/features/teacher/services/teacher_service.dart`, `lib/features/notifications/services/notification_service.dart`, `lib/core/models/notification_model.dart`, `apps/web/src/features/admin/services/broadcastService.ts`, `apps/web/src/features/auth/AuthProvider.tsx`, `supabase/functions/send-push/`.

> **Verification Boundary:** Code, manifests, Edge Function logic (`audience.js` joint-section `B+C` split, `webhook_auth.js`), and `AppConstants` 2027 `sb_publishable_...` key readiness are `[VERIFIED: Repo Source]`. External Firebase Console settings (APNs/SHA-1) and hosted Edge Function secret values (`PUSH_WEBHOOK_SECRET`, `FCM_SERVICE_ACCOUNT`, `AUTH_WEB_CALLBACK_URLS`) remain `[UNVERIFIED: External Dashboard]`.

---

## 1. Firebase Configuration, Platforms & Device Token Lifecycle

### 1.1 Firebase Project & Platform Support Matrix

`[VERIFIED: Repo Source]` (`lib/firebase_options.dart`, `android/app/google-services.json`, `android/app/build.gradle.kts`, `android/app/src/main/AndroidManifest.xml`, `lib/main.dart:28-33`)

| Property | Configured Value (Secrets Redacted) | Source File |
| :--- | :--- | :--- |
| **Firebase Project ID** | `universe-e1a60` | `lib/firebase_options.dart`, `google-services.json` |
| **Project Number / Sender ID** | `336302188092` | `lib/firebase_options.dart`, `google-services.json` |
| **Firebase Storage Bucket** | `universe-e1a60.firebasestorage.app` | `lib/firebase_options.dart`, `google-services.json` |
| **Primary Android App (`com.example.universe`)** | `appId`: `1:336302188092:android:24336caef39fec99cc8539`, `apiKey`: `<REDACTED>`, OAuth client types `1` (Android) & `3` (Web) | `lib/firebase_options.dart`, `android/app/build.gradle.kts`, `google-services.json` |
| **Legacy Android Entry (`com.example.universe_v1`)** | `1:336302188092:android:2ec9294ce4175fbecc8539` *(coexisting entry in `google-services.json`; active Gradle `applicationId = "com.example.universe"`)* | `android/app/google-services.json` |
| **Android Gradle & Manifest Wiring** | `com.google.gms.google-services`, `desugar_jdk_libs:2.1.4`, `POST_NOTIFICATIONS`, default channel `universe_high_importance` | `android/app/build.gradle.kts`, `AndroidManifest.xml` |
| **iOS Platform (`TargetPlatform.iOS`)** | **Known Deferred Gap:** `lib/main.dart:28-33` calls `Firebase.initializeApp(options: DefaultFirebaseOptions.currentPlatform)` for all `!kIsWeb`, and `DefaultFirebaseOptions.currentPlatform` throws `UnsupportedError` on non-Android platforms (no `GoogleService-Info.plist`). Guard behind `defaultTargetPlatform == TargetPlatform.android` or add iOS Firebase config when enabling native iOS push. | `lib/firebase_options.dart`, `lib/main.dart` |
| **React Web (`apps/web/`)** | **Zero Firebase SDK on Web:** Admin web composes broadcasts via `public.notifications`, which triggers mobile FCM delivery server-side via `send-push`. | `apps/web/package.json` |

### 1.2 Flutter `PushService` & `public.device_tokens` Registration

`[VERIFIED: Repo Source]` (`lib/core/services/push_service.dart`, `lib/main.dart`)

1. **Initialization (`PushService.instance.init()`):** Creates `AndroidNotificationChannel('universe_high_importance', 'UniVerse Alerts', importance: Importance.high)`, requests Android 13+ `POST_NOTIFICATIONS` permission once via `_fcm.requestPermission(...)`, and wires `firebaseBackgroundHandler`, `onMessage`, `onMessageOpenedApp`, and `getInitialMessage` (routing taps to `RouteNames.notifications`).
2. **Foreground vs. Background Rendering:** Notification payloads render automatically via Android OS when backgrounded and via `FlutterLocalNotificationsPlugin` in foreground; data-only payloads render in both handlers.
3. **Token Registration & Sign-Out Cleanup:** On `AuthChangeEvent.signedIn`, calls `SECURITY DEFINER` RPC **`public.register_device_token(p_token, p_platform: 'android')`** (reassigning device tokens cleanly on account switch) and listens to `_fcm.onTokenRefresh`. On sign-out, deletes the row from `public.device_tokens` and calls `_fcm.deleteToken()`.

---

## 2. End-to-End Push Notification Pipeline & Joint-Section Fan-Out

`[VERIFIED: Repo Source]` (`apps/web/src/features/admin/services/broadcastService.ts`, `lib/features/teacher/services/teacher_service.dart`, `lib/core/models/notification_model.dart`, `supabase/functions/send-push/`)

```mermaid
sequenceDiagram
    autonumber
    participant Producer as Admin (React Web)<br/>or Teacher (Flutter Mobile)
    participant DB as Supabase Postgres<br/>(public.notifications)
    participant Trigger as DB Webhook Trigger<br/>(send_push_on_notification)
    participant Edge as Edge Function: send-push<br/>(webhook_auth.js + audience.js)
    participant Google as Google OAuth2<br/>(oauth2.googleapis.com/token)
    participant FCM as FCM HTTP v1 API<br/>(universe-e1a60)
    participant Device as Android Client<br/>(PushService)

    Producer->>DB: INSERT INTO public.notifications<br/>(title, body, type, sent_by, target_role, target_batch, target_section)
    Note over DB,Trigger: Production: ENABLED (supabase_functions.http_request)<br/>Staging (oqwvxplteqtlrhktsplj): ABSENT (0 webhooks)
    DB->>Trigger: AFTER INSERT row payload { record }
    Trigger->>Edge: POST /functions/v1/send-push<br/>Header: x-webhook-secret: <REDACTED>
    Edge->>Edge: protectWebhook(): verify PUSH_WEBHOOK_SECRET<br/>(503 if unset, 401 if mismatch)
    Edge->>DB: Service-Role SELECT id FROM profiles<br/>(target_section split on '+' -> .in('section', ...))
    Edge->>DB: Service-Role SELECT token FROM device_tokens<br/>WHERE user_id IN (...)
    Edge->>Google: RS256 JWT assertion (FCM_SERVICE_ACCOUNT)<br/>(cached ~59 min in memory)
    Google-->>Edge: Short-lived Bearer access_token
    loop For each target FCM token
        Edge->>FCM: POST /v1/projects/{project_id}/messages:send<br/>(notification + data + android.priority="high")
        FCM-->>Device: OS Push / PushService heads-up banner
        alt HTTP 400 or 404 (unregistered/stale token)
            Edge->>DB: DELETE FROM device_tokens WHERE token IN (stale)
        end
    end
```

### 2.1 Producer Entry Points into `public.notifications`

All notification producers write strictly valid `notifications.type` enum values (`'university' | 'class_cancel' | 'room_change' | 'test_reminder' | 'assignment' | 'exam'`):
1. **React Web Campus Broadcast (`broadcastService.ts`):** Admin announcements with optional `target_role`, `target_batch`, and `target_section`.
2. **React Web Routine Publish & Resource Notices (`timetableEngineService.ts`, `ManageResourcesPage.tsx`):** Optional post-publish or resource broadcast (`type: "university"`).
3. **Flutter Mobile Teacher Class Cancellation (`teacher_service.dart`):** Two-step write — Step 1 inserts into `public.cancellations` (`supabase_realtime`); Step 2 inserts into `public.notifications` (`type: 'class_cancel'`, returning `CancellationOutcome.partialSuccessNotificationFailed` if Step 2 fails).

### 2.2 1:1 Joint-Section (`B+C`) Audience Parity

- **3-Dimension AND Semantics + Joint-Section Split (`[VERIFIED: Repo Source]`):** Both `supabase/functions/send-push/audience.js:7-17` (covered by `audience_test.js` / `audience_cases.js`) and `NotificationItem.matchesAudience` (`lib/core/models/notification_model.dart:62-89`, covered by `test/stage_5c_mobile_parity_test.dart`) treat `null` as wildcard and split `target_section` on `'+'` (`"B+C"` → `['B', 'C']` via `.in('section', sections)` in Edge Function and set membership in Flutter). Consequently, joint-section cancellations and broadcasts reach both atomic `B` and `C` students across push notifications, in-app alerts, and routine views.

### 2.3 Staging vs. Production Push Isolation

- **Production (`yxqyrjyzxitrgkhgauli`):** Trigger `send_push_on_notification` is enabled on `public.notifications` alongside `send-push` Edge Function (`verify_jwt: false`, `PUSH_WEBHOOK_SECRET` gated).
- **Staging (`oqwvxplteqtlrhktsplj`):** Zero triggers exist on `public.notifications` (`supabase_functions` schema absent), and `20261021214512_reconstructed_baseline.sql` aborts if a push webhook is present. Admin broadcast E2E tests on Staging carry zero risk of dispatching real FCM pushes.

---

## 3. Google OAuth 2.0, Deep Links & 2027 Supabase API Key Readiness

`[VERIFIED: Repo Source]` (`lib/core/constants/app_constants.dart`, `lib/features/auth/services/auth_service.dart`, `auth_callback_policy.dart`, `android/app/src/main/AndroidManifest.xml`, `ios/Runner/Info.plist`, `apps/web/src/features/auth/AuthProvider.tsx`)

### 3.1 Platform-by-Platform OAuth & Deep-Link Matrix

| Platform | Google Sign-In Mechanism | Auth / Recovery / Invite Callback URIs | Verified Configuration & Notes |
| :--- | :--- | :--- | :--- |
| **Android (`lib/` Native)** | Native Google Account Chooser (`GoogleSignIn(serverClientId: AppConstants.googleWebClientId)`) → `_supabase.auth.signInWithIdToken(...)`. | • Login/OTP: `com.example.universe://login-callback/`<br/>• Reset & `invite-admin` native default: `com.example.universe://reset-callback/` | `AndroidManifest.xml` sets `flutter_deeplinking_enabled = false` and registers intent filters for both callback hosts. `AppConstants.supabaseAnonKey` (`lib/core/constants/app_constants.dart:6-9`) **already defaults to a 2027-ready opaque `sb_publishable_...` key** (overrideable via `--dart-define=SUPABASE_ANON_KEY=...`). |
| **iOS (`ios/Runner/Info.plist`)** | Shares `AuthService.signInWithGoogle()` (native iOS OAuth expansion deferred). | `Info.plist` sets `FlutterDeepLinkingEnabled = false` and preserves `CFBundleURLSchemes`: **`io.supabase.universe`** and **`com.example.universe`**. | Deep-link schemes & Supabase contracts are continuously preserved. Deferred iOS items: `GIDClientID` / reversed client scheme in `Info.plist`, iOS `clientId` in `AuthService`, and iOS Firebase options (§1.1). |
| **React Web (`apps/web/`)** | Browser OAuth 2.0 PKCE redirect (`signInWithOAuth({ provider: "google", options: { redirectTo: "${window.location.origin}/" } })`) → `${origin}/?code=...` → `extractAndScrubPkceCode()` + `exchangePkceCodeOnce()` → `resolveAdminGate`. | **Unified Root Trailing-Slash Callback (`${window.location.origin}/`)** across Google OAuth, Password Reset, and `invite-admin`. | Production (Env B): `https://universe-admin-exi.pages.dev/`; Staging (Env A): `https://universe-bfi.pages.dev/`; Local dev: `http://localhost:5173/`. Legacy Flutter Web (`web/`) is **pruned**. |

### 3.2 Required External Dashboard Allowlists (Zero Wildcards)

`[UNVERIFIED: External Dashboard]` (Verified by owner in external consoles per `docs/deployment/CLOUDFLARE_PAGES_AND_CUTOVER_RUNBOOK.md`)

1. **Supabase Auth → URL Configuration → Redirect URLs:**
   - Mobile: `com.example.universe://login-callback/`, `com.example.universe://reset-callback/` (plus legacy `com.example.universe_v1://` where retained).
   - Staging (Env A): `https://universe-bfi.pages.dev/`, `http://localhost:5173/`.
   - Production (Env B): `https://universe-admin-exi.pages.dev/`.
2. **Supabase Edge Functions → `invite-admin` Secret `AUTH_WEB_CALLBACK_URLS`:** Comma-separated exact trailing-slash URLs matching the environment (zero wildcards).
3. **Google Cloud Console → OAuth 2.0 Web Client (`336302188092-e8h8...`):**
   - Authorized redirect URIs: `https://yxqyrjyzxitrgkhgauli.supabase.co/auth/v1/callback` (Production) and `https://oqwvxplteqtlrhktsplj.supabase.co/auth/v1/callback` (Staging).
   - Authorized JavaScript origins: `https://universe-bfi.pages.dev` and `https://universe-admin-exi.pages.dev`.
