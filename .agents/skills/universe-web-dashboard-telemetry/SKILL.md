---
name: universe-web-dashboard-telemetry
description: End-to-end dynamic skill for /admin/dashboard combining expressive personalized widgets (pointer sheen, Scheduling Health BentoGauge + Room Coverage & Room-Slot Load meters, RollingNumber/DigitPopIn, Recharts v3 ChartContainer & 5-lens Distribution Explorer, ScheduleComparisonCard, keyboard bar readout) with 100% verified real Supabase/FastAPI data contracts and strictly accurate metric terminology in apps/web/. Load alongside react-web-academic-design-system and react-admin-backend-contracts before editing AdminDashboardPage.tsx or adminDashboardService.ts.
---

# UniVerse Web — Dynamic Command Dashboard & Verified Telemetry

## 1. Activation & Non-Conflicting Boundary
Load this skill whenever building or modifying:
- `apps/web/src/features/admin/pages/AdminDashboardPage.tsx`
- `apps/web/src/features/admin/services/adminDashboardService.ts` (read-only verification/derivations only — zero schema changes or unbacked queries)
- Dashboard analytics, coverage rings, threshold meters, and command hero components under `apps/web/src/features/admin/components/`

**Harmony With Existing Skills:**
- `react-admin-backend-contracts` & `ui-backend-policy-correlation` lock exact Supabase table/column truth and prevent fabricated telemetry.
- `react-web-academic-design-system` locks Theme v3 tokens (`tokens.css`), Recharts flat-top explicit-axis craft, and opaque-sRGB contrast.
- **This skill owns** making `/admin/dashboard` the most visually dynamic internal screen in `apps/web/` while keeping every single number, ratio, and warning 100% honest and backend-derived.

## 2. Mandatory Live Repository Verification (Run First)
Inspect `apps/web/src/features/admin/services/adminDashboardService.ts` before writing UI code:
1. Verify exact TypeScript keys returned by `fetchAdminDashboardCounts`.
2. Confirm whether `timetable_rooms` and `timetable_faculty` head counts filter `.eq("is_active", true)` or count all rows — match UI labels strictly (`Active Rooms` vs. `Configured Rooms`).
3. Confirm whether active `routines` rows include `is_service = true` rows.
4. Inspect `AdminRoutinePage.tsx` & `AcademicTimetableMatrix.tsx` to verify which URL query parameters (`?tab=grid&lens=...&batch=...&day=...&room=...`) are actively parsed before wiring optional chart drill-down links.

## 3. Non-Negotiable Metric & Data-Integrity Rules
1. **Room Coverage vs. Actual Room Utilization:**
   - `distinctNonTbaRooms / roomsCount * 100` MUST be named **Room Coverage** (rooms assigned >= 1 time in active routine) — **NEVER** *Room Utilization* or *Capacity Utilization*.
   - Per-room chart counts MUST be named **Scheduled Classes by Room** (entry count only — never imply crowding).
   - **Actual Room Utilization** (hourly room-slot capacity consumed / available room-slot capacity) is **deferred** pending a verified backend capacity denominator. Do NOT fabricate it.
2. **Configured Inputs Present vs. Operational Readiness:**
   - Counting non-zero records across 4 baseline tables (`timetable_rooms`, `timetable_faculty`, `timetable_distribution_boards`, active `routines`) MUST be labeled **Configured Inputs Present**, explicitly stating that full clash/policy validation executes in Routine Operations preflight (`ImportMissingFacultyModal`, `CourseRoomPoolReviewModal`) and live Track 2 `scheduling-live-gates`.
   - Use semantic Phosphor icons (`CheckCircle`, `WarningCircle`, `MinusCircle`) — **zero unchecked boxes** — and keep all primary action buttons full-contrast at rest.
3. **Descriptive Analytics vs. Operational Warnings (Zero Arbitrary Thresholds):**
   - All 5 descriptive lenses in `RoutineDistributionExplorer` (**By Day**, **By Batch**, **By Section**, **By Room (Full Roster)**, **By Teacher (Full Roster)**) and `ScheduleComparisonCard` (side-by-side daily comparison for up to 4 selected teachers, sections, or rooms) are strictly **descriptive analytics** — **ZERO arbitrary % health thresholds** (never attach invented `<=22%` / `>28%` warning/critical badges to daily share).
   - Reserve operational warning strips strictly for verifiable conditions: `0` configured rooms/faculty, `0` course assignments (`missing-baseline-warning`), `TBA`/blank room entries `> 0` (`dashboard-tba-warning`), R7 off-day advisories (`dashboard-r7-advisory-link`), or query/engine failures.
   - The composite **Scheduling Health (`0–100`)** score (`deriveSchedulingHealth` in `dashboardMetrics.ts`) must derive strictly from verifiable published-schedule & catalog invariants (hard clashes, cap/gap breaches, TBA rooms, missing pools, tight slot capacity, narrow spread, faculty 5/day & section 6/day worst-case days, single-class days, R7 advisories, missing baseline) and display its breakdown transparently.
4. **Zero Synthetic Loops:** Never run autonomous `setInterval` random ticks or fake ECG waveforms. Numeric transitions fire **only** on real initial hydration or manual **Refresh** updates.

## 4. Verified 9-Field Metric Contract

| Metric Name | Administrative Purpose | Formula | Numerator | Denominator | Data Source | Time Scope | Limitations | Fallback |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **Active Routine Entry Count** | Total live scheduled class meetings | `activeRoutines.length` | Active rows (`is_active = true`) | None | `public.routines` via `fetchAdminDashboardCounts` | Active published routine | Verify `is_service` inclusion in repo | `0` + setup CTA |
| **Daily Schedule Distribution (Descriptive)** | How active meetings spread across Sun–Sat | `count(day) / total * 100`; `mean = total / activeDays` | Active entries on day `d` | `total` | `public.routines(day)` | Active published routine | Strictly descriptive — zero arbitrary health thresholds | Empty chart state -> `/admin/routine?tab=generate` |
| **Scheduled Entries by Batch (Descriptive)** | Weekly class volume per student cohort | Group active rows by trimmed `batch` (Top 10 + `Other`) | Entries per `batch` | None | `public.routines(batch)` | Active published routine | Meeting count only, not student headcount | Empty chart state |
| **Scheduled Classes by Room (Descriptive)** | Full-roster scheduled meetings across all rooms | Group active rows by normalized `room` (excl. blank/`TBA`, all rooms ranked + optional 0-class catalog rooms) | Entries per room | None | `public.routines(room)` + `timetable_rooms` | Active published routine | Entry count only — never claim capacity saturation | Empty chart state |
| **Weekly Teaching Load by Faculty (Descriptive)** | Full-roster weekly teaching load per faculty member | Group active rows by teacher acronym (Theory + Lab split) + `departmentMean` | Entries per teacher | None | `public.routines(teacher_code)` + `timetable_faculty` | Active published routine | Meeting count only; reflects active routine rows | Empty chart state |
| **Scheduled Entries by Section (Descriptive)** | Per-section weekly load within each batch | Group active rows by `(batch, section)` (incl. joint `B+C`/`F+G`) | Entries per section | None | `public.routines(batch, section)` | Active published routine | Meeting count only, not student headcount | Empty chart state |
| **Room Coverage** | Proportion of configured rooms used >= 1 time | `(distinctNonTbaRooms / roomsCount) * 100` | Distinct non-blank, non-`TBA` rooms in active `routines` | `roomsCount` (`timetable_rooms`; verify `is_active` filter) | `public.routines(room)` + `timetable_rooms` | Active routine vs. room catalog | Presence only — **not** hourly slot capacity utilization | Show `—` if `roomsCount === 0` |
| **Unassigned (`TBA`) Room Entries** | Live rows missing a concrete room | Count active rows where trimmed `room` is blank or `/^TBA$/i` | Blank/`TBA` active rows | None | `public.routines(room)` | Active published routine | String presence only; lab-pool rules run in preflight | Show `—` when active routine is empty |
| **Configured Inputs Present** | Which of the 4 baseline layers have >= 1 row | `(rooms>0)+(faculty>0)+(courseAssignments>0)+(activeRoutines>0)` | Populated categories | `4` | `timetable_rooms`, `timetable_faculty`, `timetable_distribution_boards`, `routines` | Current live DB state | Presence only — does NOT certify solver/preflight readiness | `0 / 4` with direct config links |
| **Active Version & Latest Solver Run** | Active version & most recent run outcome | Active `routine_versions.semester_label` + latest `timetable_runs` | N/A | N/A | `routine_versions`, `timetable_runs` | Active version & latest run | Latest run only (full archive in `?tab=archive`) | *"No active version"* / *"No runs yet"* |
| **Governance & Comms Counts** | Exact footprint of users, whitelists, resources, notices | Head counts per table | Rows per table | None | `profiles`, `whitelists`, `resources`, `notifications` | Current live DB state | Totals only; no historical deltas | `0` cleanly |
| **Scheduling Health (Composite `0–100`)** | Overall published timetable health & constraint tightness | `deriveSchedulingHealth(...)` (`healthy` / `constrained` / `degraded` / `unavailable`) | `100 - deductions` | `100` | `public.routines`, `timetable_rooms`, `timetable_faculty`, `timetable_runs`, `timetable_settings` | Active published routine | Transparently shows Room Coverage & Configured Room-Slot Load sub-metrics | `unavailable` if no active routine |
| **Side-by-Side Daily Comparison** | Compare daily class spread across up to 4 teachers, sections, or rooms | `buildDailyComparisonSeries(rows, mode, selected)` | Entries per day per entity | None | `public.routines` via `ScheduleComparisonCard` | Active published routine | Strictly descriptive meeting counts across Sun–Sat | Empty selection prompt |
| **Engine Reachability** | FastAPI solver live status | `GET ${VITE_TIMETABLE_BASE_URL}/` (5s timeout) | HTTP liveness probe | N/A | `apps/web/src/services/engineHealth.ts` | Live 60s probe | Liveness only, not Render RAM/queue | `Engine · Preview` / `Offline` |

## 5. Personalized Visual Composition (12-Col `7 / 5` Split at `>= 1120px`)
1. **Command Overview Hero (`cards.md` + `bloom-widgets-guide.md` + `dashboard.md`):**
   - Elevated Theme v3 panel featuring CSS Houdini **`@property` state-tone morphing** (`--tone-rim`, `--tone-glow`, `--tone-intensity` smoothly transitioning over `600ms cubic-bezier(0.16, 1, 0.3, 1)` between healthy X-Azure, warning Amber, and conflict Rose), a subtle **`BentoLight`** top-edge atmospheric tint, and a fine-pointer-only **calibrated Bloom `--mx`/`--my` pointer sheen** (`12%–16%` Dark / `8%–10%` Light via `color-mix(in oklab, var(--accent-brand) ...)`, disabled on touch and reduced motion).
   - Displays `<= 24px` page title, Active Version dot-pill, honest `EngineHealthBadge`, last-checked timestamp, `StatefulButton` **Refresh**, and 1 primary CTA (`Open Routine Operations ->`).
   - Animate real numeric count deltas on hydration, Refresh, and tab switches using **`@number-flow/react` (`RollingNumber`)** (`tabular-nums`, zero synthetic `setInterval` ticks, accessible `<span>` fallback in jsdom/reduced-motion) alongside diff-aware **`DigitPopIn`** (animating only changed digits via `translateY(6px -> 0)` + `opacity`, **zero blur**).
2. **Conditional Operational Warning Strip (`3px` left border):**
   - Renders ONLY when a verifiable operational warning exists (`0` rooms/faculty, `0` course assignments, or `TBA > 0`).
3. **Left Primary Column:**
   - **Active Routine Distribution Explorer (`RoutineDistributionExplorer.tsx`):**
     - `AnimatedTabs` (`role="tablist"`, `By Day` | `By Batch` | `By Section` | `By Room` | `By Teacher`, with search/sort controls for full-roster lenses) over Recharts v3 `ChartContainer` (`--chart-1..--chart-4`, explicit axes, flat unrounded bar tops, sibling-bar hover dimming `0.35`, dashed weekly mean `ReferenceLine` on `By Day` with dynamic Friday Jummah note).
     - Keep Recharts v3's native `accessibilityLayer={true}` active (do NOT attach a conflicting custom keydown engine on the wrapper); sync hovered/focused datum into an interactive **bar-scrub highlight rail & `aria-live="polite"` inspection readout strip** beneath the chart.
   - **Configured Inputs Present Pipeline:** Hairline-divided 4-stage baseline presence list with semantic icons, full-contrast links, and Track 2 `scheduling-live-gates` cleanly separated in the footer.
4. **Right Secondary Column & Bottom Full-Width Row:**
   - **Scheduling Health & Coverage Visual Panel (`RoomCoverageRing.tsx` + `BentoGauge` + `ThresholdMeter`):**
     - Compact Theme v3 **`BentoGauge`** (`size="compact"`, 48-tick radial dial, smooth `motion.path` arc + non-blur semi-transparent underlay, `+6°` hover rev, `@number-flow/react` `RollingNumber` center score) for **Scheduling Health (`0–100`)** with transparent **Room Coverage** (`distinctNonTbaRooms / roomsCount`) and **Configured Room-Slot Load** sub-metrics (zero Bloom lime `#E4F25B`, zero `filter: blur(...)`, zero drifting blobs).
     - Semantic ARIA `ThresholdMeter` (`role="meter"`) bars for **Configured Baseline Categories (`X / 4`)** and **Unassigned (`TBA`) Room Entries**.
   - **Latest Solver Run & Governance Ledger:** Latest `timetable_runs` card + dissolved `<Link>` rows (`profiles`, `whitelists`, `resources`, `notifications`).
   - **Schedule Comparison Card (`ScheduleComparisonCard.tsx`):** Full-width bottom panel comparing daily class distributions side by side for up to 4 selected teachers, sections, or rooms (`AnimatedTabs` `Teacher | Section | Room` + Recharts v3 grouped `BarChart`).
5. **All 5 Async States:** Layout-matched skeleton loading, actionable first-use empty state, zero-match state, recoverable error card with 1-click Retry (*Service Recovery Paradox*), and honest Dev Preview state.

## 6. Verification & Acceptance Gates
- [ ] Every displayed value, ring, meter, and bar traces 1:1 to `adminDashboardService.ts` or `engineHealth.ts`.
- [ ] Zero mislabeled "Utilization" / "Operationally Ready" claims and zero invented daily % thresholds.
- [ ] Native Recharts v3 keyboard traversal updates the `aria-live="polite"` readout cleanly.
- [ ] `npm --prefix apps/web run typecheck`, `test` (including unit tests for Room Coverage, TBA count, and zero mislabeling), and `build` exit 0; Light & Dark screenshots inspected at `1440x900`, `1024x768`, and `390x844`.
