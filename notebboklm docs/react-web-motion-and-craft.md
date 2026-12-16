---
name: react-web-motion-and-craft
description: Governs marketable web onboarding & interactive product showcases, motion physics, timing budgets, progressive disclosure, invisible UI for dense admin dashboards, and error recovery in apps/web/. Load before building onboarding flows, interactive controls, modals, drawers, tables, or async workflows.
---

# UniVerse React Web — Onboarding, Motion Physics & Operational Craft

## 1. Complete Async & Interactive State Coverage
1. **All 5 States Required on Every Async Surface:** `loading` (layout-matched skeleton, zero layout shift), `first-use empty` (actionable setup guidance), `zero-filter-match empty` (1-click clear filters), `recoverable error` (*Service Recovery Paradox*: clear diagnosis + 1-click retry preserving user input), and `locked / staged capability` (truthful backend gate).
2. **Optimistic Updates (< 400ms):** Apply reversible admin edits promptly and roll back cleanly with an error toast + subtle horizontal shake if Supabase rejects the write.
3. **Explicit Control States:** Support `default`, `hover`, `focus-visible`, `active`, `disabled`, and `loading` on every interactive element.

---

## 2. Public Institutional Entry (`/`) & Post-Auth Activation
1. **User-Controlled Illustrative Timetable Preview (`AcademicLedgerPreview`):**
   - Center `/` around an interactive, user-controlled 2D CSS Grid timetable specimen demonstrating Leading University CSE constraints (e.g., *Friday Jummah Hard Block*, *Faculty Off-Day*, *6-Slot vs. 7-Slot Grid*, *Section / Faculty / Room Lens*) across both **Crisp Daylight Light** and **X-Grade Carbon Obsidian Dark** modes.
   - **Zero Auto-Play & Scoped `/` 3D-to-Flat Stage:** Respond strictly to explicit user clicks (`motion/react` `layout` springs / CSS transitions) — **zero involuntary auto-cycling timers on the timetable specimen**, zero fluted bezels, and zero orbital rings. A scoped interactive 3D spatial depth is authorized **strictly on `/`**: a pointer-reactive 3D perspective stage on `AcademicLedgerPreview` (`rotateX`/`rotateY` max `±6°–8°`, flattening cleanly to `0°` when interacted with or focused) and a 3D `(x, y, z)` perspective-projected `RelationalNodeField` canvas with cursor pull & click ripple (paused off-screen/hidden-tab, static under `prefers-reduced-motion: reduce`). Keep `/admin/*` strictly free of 3D tilt.
   - **Authorized `/` Storytelling Craft:** See [`universe-web-landing-storytelling`](../universe-web-landing-storytelling/SKILL.md) for scoped `/` ambient and scroll storytelling elements — viewport-paused `RelationalNodeField`, 3-stop Theme v3 `ChromaticTextReveal`, `AnimatedBeam` ecosystem topology, choreographed `motion/react` `layout` springs on `/` playground cells, `BentoGauge` (hover rev + rolling readout), and GPU-only `ScrollReveal` (`transform` + `opacity` only, zero `filter: blur()`).
   - **Truthfulness Guardrail:** Label pre-auth data as an *Illustrative Institutional Preview* powered by client-side fixtures; never call live backend endpoints unauthenticated.
2. **Role Signposting & Verified Dashboard Telemetry:**
   - Guide Students and Teachers clearly toward the **Flutter Mobile** companion app while keeping authenticated web focused on Administrators.
   - On `/admin/dashboard`, follow [`universe-web-dashboard-telemetry`](../universe-web-dashboard-telemetry/SKILL.md) to surface **Configured Inputs Present** (100% derived from live Supabase baseline tables, cleanly separated from Routine Operations preflight and Track 2 `scheduling-live-gates`), the composite **Scheduling Health (`0–100`)** gauge alongside Room Coverage & Configured Room-Slot Load sub-metrics, the 5-lens `RoutineDistributionExplorer`, and `ScheduleComparisonCard`, with zero hardcoded fixture hashes or fake completion badges.

---

## 3. Motion Physics & Timing Budgets (`motion/react` + CSS)
Use the single **`motion`** package (`motion/react`) plus CSS transitions, alongside approved expressive utilities (`@number-flow/react`, `canvas-confetti`, `react-resizable-panels`) — never install `framer-motion` alongside `motion`. See [`universe-web-tactile-interactions`](../universe-web-tactile-interactions/SKILL.md) for canonical `shared/motion/tokens.ts`, strict WAI-ARIA separation (`role="tablist"` for in-page `AnimatedTabs` vs. `<nav>` + `<NavLink aria-current="page">` for route/URL navigation), `StatefulButton`, `HoldToConfirmButton` (`800ms` press-and-hold ring + keyboard fallback), `BentoGauge` (hover rev), expressive `.icon-action-*` micro-keyframes, origin-aware popovers, paired `RulerSlider`, and the compact `28–32px` active-solver `IntersectingRings` indicator (static under `prefers-reduced-motion`).
- **Reduced-Motion-Safe Milestone Celebrations (`canvas-confetti`):** Authorized strictly on genuine user wins (landing playground conflict-free resolution, CP-SAT `20/20` validation pass, routine Publish success) via `celebrateMilestone`, gated by `prefers-reduced-motion: reduce` (`disableForReducedMotion: true`) and Theme v3 palette tokens.
- **Choreographed Springs:** Subtle playful spring settle is authorized on tactile instruments (`BentoGauge` `+6°` hover rev, `/` playground `AcademicLedgerPreview` `motion/react` `layout` cell choreography, `HoldToConfirmButton` progress fill, and `.icon-action-*` hover micro-keyframes), while dense CRUD table row stagger remains `0ms`.

| Interaction | Timing | Easing / Physics | Mandatory Rule |
| :--- | :--- | :--- | :--- |
| **Entrances (Panels, Drawers)** | `180–240ms` | `cubic-bezier(0.16, 1, 0.3, 1)` | Crisp settle; **zero bounce on admin UI.** |
| **Exits (Dismissals)** | `140–180ms` | `ease-in` / fast `ease-out` | **~20% shorter** than entrances. |
| **Popovers & Dropdowns** | `150–220ms` | `ease-out`, `scale(0.95 -> 1)` | Origin-aware from trigger. |
| **Shared-Element Switches** | `220–300ms` | `ease-in-out` / damped spring | Reuse `layoutId` for view switches & active pills. |
| **Press Feedback** | `100–140ms` | `scale(0.97)` on pointer down | Do not continuously tween while held. |
| **List Row Stagger** | `30ms` / row (max `6`) | `ease-out` | Never stagger dense operational tables. |
| **Validation Error** | `260ms` | Horizontal shake (`±4px`) | Pair with inline error message & focus move. |

- **GPU-Safe Contract, View Transitions & Scoped Reflow Exception:** Animate **`transform`**, **`opacity`**, and **`clip-path`** (for CSP-safe WAAPI `document.startViewTransition` theme switching) only — zero `filter: blur(...)` animations. The single authorized layout-reflow exception is the click-only desktop sidebar grid-track collapse (`240px <-> 68px` at `>= 1100px`, `contain: layout style` on the main column); mobile/tablet drawers (`< 1100px`) must remain pure GPU `transform: translateX`. Wrap app root in `<MotionConfig reducedMotion="user">`; under `@media (prefers-reduced-motion: reduce)` and `@media print`, render static assembled states immediately.
- **Radix Tooltips:** Use `delayDuration={400}` and `skipDelayDuration={0}`.

---

## 4. Dense Admin Console, Distribution Studio & Print Craft
1. **Custom 2D Scheduling Matrices & Print:**
   - Render schedules in `AcademicTimetableMatrix` (Section / Faculty / Room lenses + Compact List toggle, dynamic midday break slot, 7-day `Sun–Sat` week with Friday Jummah lock) and `CommitteeDaySheetView` (Official Leading University day sheet with single-sheet Landscape A4 `@media print` formatting).
2. **In-Browser Course Distribution Studio & Persistent Board:**
   - Enable structured offering composition, workbook generation (`distributionXlsxBuilder`), and persistent Course Distribution Board snapshots (`public.timetable_distribution_boards` with graceful `localStorage` fallback pre-migration) without fabricating server persistence when Track 2 Gate A–D probes fail closed on an unpromoted target.
3. **Progressive Disclosure & Keyboard Fluency:**
   - Hide secondary row actions and copy buttons until hover/`focus-within`; dim inactive rows cleanly; show corner-triangle override indicators with Radix Tooltips; reveal bulk bars only when `>= 1` row is selected.
   - Use Docked Inspectors (`>= 1100px`), Modals for destructive/publish confirmations, and `cmdk` Comboboxes when selecting from `> 10` items.
   - Support `/` to focus search, `Esc` to dismiss overlays, arrow-key traversal, and `>= 36px` desktop / `>= 44px` mobile touch targets.
   - **Honest Solver Telemetry:** Reflect real FastAPI job states (`queued`, `ingesting`, `solving`, `rendering`, `done`, `failed`), real elapsed time vs. configured `time_limit_s` (`60–1200s`, default `600s`), and live backend `progress_detail` (`daytime_utilization_pct`, `online_current`, `online_floor`) — never fake progress percentages.
