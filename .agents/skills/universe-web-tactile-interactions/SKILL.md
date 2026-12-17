---
name: universe-web-tactile-interactions
description: End-to-end dynamic skill for cohesive cross-app micro-interactions, navigation semantics, theme transitions, profile ergonomics, tactile form sliders, and solver feedback across apps/web/. Adapts BeUI motion tokens/StatefulButton/ActionSwapCascade/RulerSlider/lib-touch, Smooth UI AnimatedTabs, BoardUI WAAPI View Transitions ThemeToggle, transitions.dev touch-press & dropdown origin motion, Verdara global / search & forced-colors, and Amicro compact IntersectingRings solver indicator strictly into UniVerse Theme v3 without library conflicts. Load alongside react-web-academic-design-system and react-web-motion-and-craft.
---

# UniVerse Web — Personalized Tactile Interactions, Navigation & Admin Craft

## 1. Activation & Non-Conflicting Boundary
Load this skill whenever building or modifying:
- Shared motion & UI primitives (`apps/web/src/shared/motion/tokens.ts`, `apps/web/src/components/ui/`)
- Theme switching (`apps/web/src/shared/theme/ThemeProvider.tsx`, `apps/web/src/shared/theme/ThemeSwitcher.tsx`)
- Navigation shell & global quick-search (`apps/web/src/features/admin/AdminShell.tsx`)
- Profile page (`apps/web/src/features/admin/pages/AdminProfilePage.tsx`)
- Bounded numeric settings & active solver feedback (`TimetableSettingsPage.tsx`, `GenerateRoutineTab.tsx`)
- Cross-screen operational interactions (`ManageRooms`, `ManageFaculty`, `ManageCourseAssignments`, `ManagePublished`, `ManageUsers`, `CampusBroadcast`, `ManageResources`)

## 2. Reconciled System Rules (Zero Contradictions Across Skills)
1. **Strict Single Stack:** Use `motion/react` (wrap root in `<MotionConfig reducedMotion="user">`), `@phosphor-icons/react`, Radix UI, Tailwind CSS v4, and `ThemeProvider`, alongside the approved MIT expressive utilities (`@number-flow/react`, `canvas-confetti`, `react-resizable-panels`). **Never install** `framer-motion`, `lucide-react`, `@remixicon/react`, `react-aria-components`, `@base-ui/react`, or `next-themes`.
2. **GPU-Safe Contract + Single Scoped Reflow Exception:**
   - Standard animations use **`transform`**, **`opacity`**, and **`clip-path`** (WAAPI View Transitions) ONLY. **Zero `filter: blur(...)` animations** anywhere.
   - **Desktop Sidebar Reflow Exception (`>= 1100px`):** `grid-template-columns: var(--sb-w) minmax(0, 1fr)` (`240px <-> 68px`, `220ms EASE_DRAWER`, click-only, persisted to `localStorage["universe-sidebar-collapsed"]`, `contain: layout style` on main column) so 2D scheduling matrices reclaim real workspace width. Mobile/tablet drawers (`< 1100px`) MUST use pure GPU `transform: translateX(-100% -> 0)`.
3. **Strict Navigation Semantics (W3C WAI-ARIA APG):**
   - **In-Page Tab Panels (`AnimatedTabs` with `role="tablist"`, `role="tab"`, `aria-selected`, `ArrowLeft`/`ArrowRight`/`Home`/`End`):** Use ONLY for local in-page panel switches (Landing Convergence & Specimen lenses, Dashboard `By Day | By Batch | By Section | By Room | By Teacher` & `ScheduleComparisonCard` `Teacher | Section | Room`, Users `Directory | Whitelists`, Broadcast `Compose | History`).
   - **Route / URL Navigation (`<nav aria-label="...">` + React Router `<NavLink>` / `<Link>` with `aria-current="page"`):** Use for Sidebar links, Landing Masthead anchors, and URL-routed operational tabs (`/admin/routine?tab=...`) so native right-click, middle-click, Ctrl/Cmd+click, and browser history work untouched while sharing the exact same crisp `layoutId` active underline/pill.
4. **Admin Quietness:** Zero decorative idle loops, zero bounce (`easeOutBack`), zero `MetallicButton`, and `0ms` row stagger on dense CRUD tables inside `/admin/*`.

## 3. Canonical Motion Tokens (`apps/web/src/shared/motion/tokens.ts`)
```ts
export const EASE_OUT = [0.16, 1, 0.3, 1] as const;
export const EASE_IN_OUT = [0.77, 0, 0.175, 1] as const;
export const EASE_DRAWER = [0.32, 0.72, 0, 1] as const;

export const SPRING_PRESS  = { type: "spring", stiffness: 500, damping: 32, mass: 0.6 } as const;
export const SPRING_SWAP   = { type: "spring", stiffness: 460, damping: 34, mass: 0.55 } as const;
export const SPRING_LAYOUT = { type: "spring", stiffness: 380, damping: 34, mass: 0.6 } as const;
export const SPRING_PANEL  = { type: "spring", stiffness: 420, damping: 40, mass: 0.5 } as const;
export const SPRING_SNAP   = { type: "spring", stiffness: 500, damping: 40, mass: 0.5 } as const;
```

## 4. Personalized Cross-App Primitives & Features
1. **CSP-Safe Click-Origin View Transitions Theme Switch (`theme_toggle.md` adapted):**
   - Preserves 3-way `Light | Dark | System`, `localStorage["universe-web-theme"]`, and `public/theme-init.js`.
   - Uses `document.startViewTransition` + **Web Animations API** `clip-path: circle(...)` (`450ms EASE_OUT`) originating from click `(x, y)` (or button center on keyboard) + `.theme-transitioning` capture-freeze class (zero inline `<style>` tag injection, zero `data:image/svg+xml` masks — 100% Cloudflare `_headers` CSP compliant; `0ms` fallback when unsupported or under `prefers-reduced-motion`).
   - Support `glass-segmented` appearance on the `/` masthead and standard Theme v3 switcher in `AdminShell` & `/admin/profile`.
   - Required static CSS in `apps/web/src/styles/app.css`:
     ```css
     ::view-transition-old(root), ::view-transition-new(root) { animation: none; mix-blend-mode: normal; }
     .theme-transitioning, .theme-transitioning * { transition: none !important; }
     ```
2. **`AnimatedTabs` (`navigation.md` adapted) & Route Indicators:**
   - Raised monochrome active pill (`--bg-raised` + `--border-strong`) or `2px` X-Azure underline (`SPRING_LAYOUT`, reserved bold width for zero horizontal shift, instant under reduced motion).
3. **`StatefulButton`, `HoldToConfirmButton`, `ActionSwapCascade` & Expressive Icon Micro-Keyframes (`buttuns.md` + `effects_3d.md` adapted):**
   - `StatefulButton` (`idle | loading | success | error`, smooth measured width transition, `@phosphor-icons/react` `SpinnerGap` / `Check` / `WarningCircle`, `scale(0.97)` press, disabled during `loading`, `aria-live="polite"`) on all real async saves, publishes, broadcasts, and dashboard refresh.
   - `HoldToConfirmButton`: Press-and-hold (`800ms` default) SVG circular progress ring around a Phosphor icon via `requestAnimationFrame` (`strokeDashoffset`, zero layout reflow) for high-stakes actions like atomic `Publish to Active Routine`. Releasing early cancels cleanly with a hint; pressing `Enter` or `Space` (or clicking under `prefers-reduced-motion: reduce`) confirms cleanly without trapping keyboard users, announcing state via `aria-live="polite"`.
   - `ActionSwapCascade` on hover/focus copy triggers (email copy on `/admin/profile`, course codes, teacher acronyms, archive filenames) and `Matrix <-> Compact List` view toggles.
   - Expressive `.icon-action-*` CSS micro-keyframes (`action-send`, `action-copy`, `action-download`, `action-archive`, `action-bell`, `action-settings`) triggered via `.group:hover .icon-action-*` / `.group:focus-visible .icon-action-*` and disabled under `@media (prefers-reduced-motion: reduce)`.
4. **Tactile `RulerSlider`, `DaySlotMatrixPicker`, `RollingNumber`, `BentoGauge` & `celebrateMilestone`:**
   - Clean Theme v3 `RulerSlider` (`role="slider"`, tick snapping, momentum disabled under reduced motion, `shared/lib/touch.ts` pointer/selection hygiene) **strictly paired with a synchronized direct `<input type="number">`** (or preset buttons) so fast desktop keyboard entry is never slowed down. Authorized placements: `GenerateRoutineTab` solver `time_limit_s` (`60–1200s`, step `30`, default `UI_DEFAULT_SOLVE_TIME_LIMIT_S = 600` with Quick/Balanced/Deep/Extended/Max presets) and bounded numeric weights/caps in `TimetableSettingsPage` / `CommitteeRulesPage`.
   - **`DaySlotMatrixPicker`** (`apps/web/src/features/admin/components/DaySlotMatrixPicker.tsx`): Interactive 7-day × 6/7-period matrix with row/column bulk toggles, disabled day-off cells, Friday Jummah (`JUM`) hard lock, optional `HH:MM–HH:MM` custom time-range entries, and a **Quick Fill** bar (`parseQuickFillSlotTokens` supporting `1,2,4,6,7`, `1.2.3.4`, `P1-P4`). Used across `ManageRoomsPage` (`booked_slots`, `available_slots`) and `ManageFacultyPage` (`external_blocked_slots`, `available_slots`, `preferred_slots`, `avoided_slots`).
   - `RollingNumber` (`@number-flow/react` wrapper with `tabular-nums`, `respectMotionPreference={true}`, and clean `<span>` fallback in jsdom / `prefers-reduced-motion: reduce`) and `BentoGauge` (48-tick radial dial, non-blur luminous underlay, `+6°` hover rev, `RollingNumber` readout).
   - `celebrateMilestone` (`canvas-confetti` wrapper): strictly gated by `prefers-reduced-motion: reduce` (`disableForReducedMotion: true`), non-DOM guards, and Theme v3 curated particle colors; triggered only on genuine wins (landing playground conflict-free resolution, CP-SAT validation pass, routine Publish success).
5. **Compact Live Solver Indicator (`IntersectingRings` + `SolverExecutionConduit`):**
   - Rewritten cleanly in `motion/react` (zero `framer-motion`) at a restrained **`28px–32px`** scale colored with `var(--accent-brand)` + `var(--border-strong)`.
   - Authorized **strictly inside active solver status cards (`GenerateRoutineTab` / `SolverExecutionConduit`)** while a real FastAPI CP-SAT job is `queued` / `ingesting` / `solving` / `rendering`, paired with elapsed vs. budget pill, 4-stage pipeline, reconnect/`429` status, and live backend `progress_detail` (`daytime_utilization_pct`, `online_current`, `online_floor`). Static ring under `prefers-reduced-motion`. Never use as a generic page loader.
6. **Global Quick-Jump Search (`/` Shortcut — from `verdara-dashboard-guide.md`):**
   - Pressing `/` outside text inputs in `/admin/*` focuses active page search or opens a clean Radix/`cmdk` workspace quick-jump dialog for routes, rooms, and faculty (`Esc` dismisses and restores focus).
7. **Touch, Popover, Split-Pane & Forced-Colors Craft (`inputs_forms.md` + `dashboard.md` + `verdara-dashboard-guide.md`):**
   - `lib/touch.ts` selection/pointer capture safety, `touch-action: manipulation`, `-webkit-tap-highlight-color: transparent`, `150ms` minimum touch-press visual hold on coarse pointers, origin-aware popover scale (`0.96 -> 1`, `160ms` enter / `120ms` exit on Radix `data-[state=open]`/`data-[state=closed]` & `data-[side=...]`), `react-resizable-panels` draggable desktop split panes (`>= 1100px`) for Matrix / Archive ↔ Docked Inspector, and `@media (forced-colors: active)` border/focus safeguards in `app.css`.
8. **3-Zone Admin Profile (`AdminProfilePage.tsx`):**
   - Preserves exact `profileService.ts` contract (reads 12 cols; writes strictly `{ name, department, designation, teacher_code }`; invalidates `["admin-own-profile"]` + `["admin-users-directory"]` + calls `AuthProvider.refreshProfile()`).
   - Zone 1: *Identity Header Card* (architectural monogram, full name, verified `Administrator` dot-pill, copyable email with `ActionSwapCascade`).
   - Zone 2: *Academic Details Form* (2-col `40px` controls, dirty-state bar with `[Discard]` + `StatefulButton` `[Save Changes]`).
   - Zone 3: *Appearance & Account Security* (`ThemeSwitcher`, Password Reset confirmation/cooldown state, Sign Out).
9. **Dense Table & Overlay Ergonomics:**
   - `36px` toolbars, upfront filter counts, `:focus-within` + touch visibility on hover-revealed row actions, contextual bulk bars only when `selectedCount >= 1`, `z-[60]`/`z-[61]` viewport-centered Radix modals (preserving `CourseRoomPoolReviewModal` & `ImportMissingFacultyModal` fixes), and intact `@media print` Landscape A4 committee sheet output.

## 5. Cross-App Interaction Timing Matrix

| Interaction | Mechanism | Timing | Scope & Semantics |
| :--- | :--- | :--- | :--- |
| **Button Press** | `scale(0.97)` + `150ms` coarse-pointer hold | `100–140ms` (`SPRING_PRESS`) | GPU-only; `touch-action: manipulation` |
| **Async Submit (`StatefulButton`)** | Width + Phosphor icon/label swap | `180–240ms` (`SPRING_SWAP`) | Locked in-flight; `aria-live="polite"` |
| **Copy / Mode Swap (`ActionSwapCascade`)** | Crisp icon/label cascade | `180ms` (`SPRING_SWAP`) | Reverts after `1.4s` on copy |
| **Validation Error** | Horizontal `translateX(+-4px)` shake + inline copy | `260ms`, zero bounce | Focus moves to field; preserves input |
| **In-Page Tab Switch (`AnimatedTabs`)** | `layoutId` raised pill / `2px` X-Azure bar | `220–260ms` (`SPRING_LAYOUT`) | Strict `role="tablist"` / `role="tab"` |
| **Route / URL Navigation** | Active `3px` X-Azure bar + `160ms` fade | `160–220ms` (`EASE_OUT`) | Strict `<nav>` + `<Link>`/`<NavLink aria-current="page">` |
| **Desktop Sidebar Rail (`>=1100px`)** | Grid `240px <-> 68px` reflow + label fade | `220ms` (`EASE_DRAWER`) | Single scoped reflow exception (`contain: layout style`) |
| **Mobile Nav Drawer (`<1100px`)** | Pure GPU `translateX(-100% -> 0)` | Enter `200ms`, exit `160ms` | Zero reflow; focus trap & restore |
| **Theme Switch (WAAPI)** | `clip-path: circle(...)` on `::view-transition-new(root)` | `450ms` (`EASE_OUT`), `0ms` fallback | 100% CSP-safe; `.theme-transitioning` freeze |
| **Bounded Numeric Scrub (`RulerSlider`)** | Tick snap beneath center needle + synced number input | Critically damped (`500/40`) | Scoped to `time_limit_s` & Settings caps only |
| **Active Solver Indicator** | `28–32px` dual-ring `IntersectingRings` (`motion/react`) | `2.2s` linear loop | Halts immediately when job finishes or under reduced motion |

## 6. Verification & Stop Gates
- [ ] `npm --prefix apps/web run typecheck`, `test`, `build`, and `test:e2e` exit 0.
- [ ] Zero CSP console warnings during WAAPI View Transitions theme toggle; verified `prefers-reduced-motion` static fallback; intact `@media print` Landscape A4 output.
- [ ] **Stop & Report** if any component requires an unapproved npm package or weakens `public/_headers` CSP.
