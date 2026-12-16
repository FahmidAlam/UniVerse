---
name: universe-web-landing-storytelling
description: End-to-end dynamic skill for the UniVerse public landing page (/), Architectural U-Bridge brand emblem (LedgerMark + favicon), plain-language-first 5-act storyboard, personalized visual craft (Relational Node Field, Theme v3 ChromaticTextReveal, toned Hero MetallicButton, seeded AnnotatedText, AnimatedBeam Ecosystem Topology, Academic BentoGrid/BentoChecklist/MagicCard/RollingNumber), PublicAuthLayout continuity, and verified 4-member monochrome ink team/advisor colophon in apps/web/. Load alongside react-web-academic-design-system and react-web-motion-and-craft before editing /, LandingPage.tsx, LedgerMark.tsx, or PublicAuthLayout.tsx.
---

# UniVerse Web — Public Landing Storytelling, Personalized Visual Craft & Brand Emblem

## 1. Activation & Non-Conflicting Boundary
Load this skill whenever building or modifying:
- `apps/web/src/features/auth/pages/LandingPage.tsx` and `apps/web/src/features/auth/PublicAuthLayout.tsx`
- `apps/web/src/features/onboarding/` (hero backdrop, convergence canvas, interactive specimen, ecosystem topology, bento showcase, team attribution)
- `apps/web/src/shared/components/LedgerMark.tsx` and `apps/web/index.html` favicon

**Harmony With Existing Skills:**
- `react-web-academic-design-system` owns the global Theme v3 token table, WCAG AA sRGB contrast floor, typography stack, and dense admin table rules.
- `react-web-motion-and-craft` owns general async 5-state coverage, `AcademicLedgerPreview` truthfulness, and admin timing budgets.
- **This skill owns** the expressive, personalized public `/` experience and brand emblem. Every expressive element below is **strictly scoped to `/`** and must never leak onto dense `/admin/*` CRUD tables.

## 2. Mandatory Pre-Edit Live Inspection
Inspect live repository files first (never guess token names or auth flows):
1. `apps/web/src/styles/tokens.css` & `apps/web/src/styles/app.css`
2. `apps/web/src/features/auth/pages/LandingPage.tsx`, `PublicAuthLayout.tsx`, and `apps/web/src/features/onboarding/components/AcademicLedgerPreview.tsx` (preserve exact auth redirects: admin -> `/admin/dashboard`, student/teacher -> `/access-required`)
3. `apps/web/src/shared/components/LedgerMark.tsx` and `apps/web/index.html` (check font weights `Source Serif 4: 400, 600, 700`, `IBM Plex Sans: 400, 500, 600`, `IBM Plex Mono: 400, 500`)
4. `apps/web/public/_headers` (enforce zero CSP violations — zero inline `<script>`, zero unauthorized external origins)

## 3. Core Personalization Law (4-Point Translation)
Before adapting any landing pattern into `apps/web/`:
1. **Palette Translation:** Strip all foreign colors (purple `#9E7AFF`, pink `#FE8BBB`, neon lime `#E4F25B`, teal-only `#012624`, multi-color rainbow sweeps). Bind every glow, beam, sheen, rim, and border strictly to Theme v3 variables (`--bg-canvas`, `--bg-surface`, `--bg-elevated`, `--bg-raised`, `--ink-*`, `--border-*`, `--accent-brand` X-Azure, and restrained Theory/Lab/Joint/Block semantics) in both Crisp Daylight Light and X-Grade Carbon Obsidian Dark.
2. **Typography & Icon Unity:** Use `Source Serif 4`, `IBM Plex Sans`, `IBM Plex Mono` (`tabular-nums`), and `@phosphor-icons/react` exclusively. Never import `lucide-react`, `@remixicon/react`, `Inter`, `Geist`, or `Matter`.
3. **Single Stack Discipline:** Use `motion/react` (existing `motion` package), `ThemeProvider`, and Radix UI. Never install `framer-motion` or `next-themes`.
4. **Plain-Language First Viewport:** Visitors unfamiliar with UniVerse's internals must immediately grasp the **problem and purpose** in Act I. Keep `CP-SAT`, `R7`, `R1–R16`, `A–L`, and internal DB terms out of Act I; introduce technical depth naturally in Acts III & IV.

## 4. End-to-End 5-Act Landing Architecture
Structure `/` with generous vertical rhythm (`80–112px` desktop, `52–68px` mobile, `max-width: 1200px`, zero scrolljacking):

1. **Floating Translucent Masthead (Antimetal + Basedash + BoardUI adapted):**
   - Sticky translucent glass bar (`backdrop-filter: blur(12px)`, Theme v3 semi-opaque fill, crisp `1px` `--border-subtle` hairline on scroll).
   - Left: Refined `LedgerMark` (`24px`) + standalone **`UniVerse`** wordmark (do NOT permanently bake `LU · Dept. of CSE` inside the logo component).
   - Center (`>= 820px`): `<nav aria-label="Landing sections">` with standard `<a href="#...">` links (`Overview`, `Live Preview`, `How It Connects`, `Team`) — never `role="tablist"`.
   - Right: Personalized `glass-segmented` `ThemeSwitcher` (WAAPI click-origin View Transition) + single crisp `Admin Sign In` CTA. Single-row on mobile.
2. **Act I — Opening Hero & Convergence Canvas (`#overview`):**
   - **Backdrop — 3D-Projected `RelationalNodeField`:** Livelier 3D `(x, y, z)` perspective-projected Canvas 2D constellation behind Act I Hero with noticeable cursor gravity, click gravity ripple, and subtle `.academic-grid-backdrop` architectural texture (see §6).
   - **Left Column (`52%`):** Quiet contextual provenance (`Leading University, Sylhet · Dept. of CSE`), `Source Serif 4` H1 (no trailing period) with personalized **`ChromaticTextReveal`** cycling 3–4 plain-language nouns (*schedule*, *classroom*, *instructor*, *semester*), plain-language subcopy, and paired CTAs:
     - Primary: Personalized **`MetallicHeroButton`** (used **ONLY** on this single Hero CTA, never inside `/admin/*`).
     - Secondary: Clean outlined `Try Live Schedule Preview` (`#preview`).
   - **Right Column (`48%`):** Elevated **Convergence Canvas** with `AnimatedTabs` (`Scattered Inputs` | `Coordinated`, `role="tablist"`) letting visitors watch 4 plain-language campus domains (*Course Offerings*, *Instructor Availability*, *Classrooms & Labs*, *Campus Calendar*) align along one X-Azure meridian via `motion/react` `layout` (`transform`+`opacity` only).
3. **Act II — Interactive Live Routine Specimen (`#preview`):**
   - Preserve and polish `AcademicLedgerPreview` inside a **scoped 3D-to-flat interactive stage** (`rotateX`/`rotateY` max `±6°–8°` driven by fine pointer, flattening cleanly to `0°` when interacted with or focused), featuring choreographed `motion/react` `layout` cell transitions, click-to-highlight instructor crosshair, and reduced-motion-safe `celebrateMilestone` (`canvas-confetti`) on conflict-free resolution wins (100% client-side fixtures, zero unauthenticated backend calls, user-controlled rule pills — **no involuntary auto-cycling timer on the timetable grid**, `AnimatedTabs` `Section | Instructor | Room`, `whitespace-nowrap` on room/course tokens like `RAB-302` / `ACL-1` / `JUMMAH`, permanent *"Illustrative institutional preview"* disclosure).
   - Use **one** seeded WAAPI **`AnnotatedText`** (`underline` in muted X-Azure) on a single key editorial phrase in Act II or Act IV.
4. **Act III — Connected Ecosystem Architecture (`#architecture`):**
   - Interactive **`AnimatedBeam`** topology (`ResizeObserver`, `useInView` off-screen pause, static path on reduced motion; clean vertical stack without horizontal SVG beams on `< 768px`) linking 3 inputs (*Course Distributions*, *Faculty & Policy Rules*, *Rooms & Lab Pools*) -> central **UniVerse CP-SAT Engine** -> **Admin Operations Portal (React Web)** & **Student & Teacher Mobile App (Flutter)**. Hovering/focusing any node illuminates connected beams and updates a truthful 1-sentence description below.
5. **Act IV — Verified Capabilities Academic Bento (`#workflow`):**
   - Theme v3 **`AcademicBentoGrid`** using `BentoCard`, subtle `BentoLight` top-edge haze (X-Azure / Teal / Amber), **`BentoGauge`** (48-tick radial dial, sweeping needle, `+6°` hover rev, `@number-flow/react` `RollingNumber` readout), and visible **`MagicCard`** (`mode="gradient"` border spotlight at `14%–20%` Dark / `10%–14%` Light re-colored to `--accent-brand` -> `--border-strong`, zero purple orbs) covering strictly **verified live capabilities**:
     - **Validation Gate (`BentoChecklist`):** Cascades real verified solver checks on viewport entry (*Zero teacher clashes*, *Zero room double-bookings*, *Friday Jummah period protected*, *Hybrid R7 off-days enforced*, *Publish gate unlocked*).
     - **Real Architecture Specs (`RollingNumber` / `NumberTicker`):** Verified factual figures only (`20` validation checks, `16` committee rules, `7` day schedule week) — never fake user/uptime counts.
     - **Preflight & Archive Craft:** Highlights live `ImportMissingFacultyModal`, `CourseRoomPoolReviewModal`, direct `.xlsx` Storage archive downloads, and Landscape A4 committee printing.
6. **Act V — Basedash-Style Borderless Monochrome Ink Team & Advisor Colophon (`#team`) & Recessed Footer:**
   - **Borderless Monochrome Ink-Engraved Portraits (`InkPortraitEntry`):** Floating borderless monochrome ink portraits (dedicated light & dark PNG assets in `apps/web/public/images/team/` with `data-ink-polarity`, zero outer card boxes or drop shadows) with hairline dividers, paired with `Source Serif 4` statements and verified attribution underneath, driven strictly by `apps/web/src/features/onboarding/data/teamAttribution.ts`.
   - Ships 4 verified non-placeholder entries (`isPlaceholder: false`): **Fahmid Alam** (Project Lead · Batch 62 G), **Swadheen Islam Robi** (Core Developer · Batch 62 G), **Shahriar Ratul** (Core Developer · Batch 62 G), and **Md. Jamaner Rahaman** (Faculty Advisor · Assistant Professor, Dept. of CSE). Keep private Student IDs and cell phone numbers excluded; never fabricate credentials or replace portraits with stock photos.
   - Auros-inspired recessed institutional footer (`--bg-canvas`, generous `52px` padding) containing the Students & Teachers Flutter Mobile App guidance strip.

## 5. Refined Logo (`LedgerMark`) & Auth Continuity
- Implement **Architectural U-Bridge** (`32x32` viewBox: two bold vertical pillars sweeping into an open `U` separated by `1.25px` structural seams from a central X-Azure base keystone and upper sync block) in `LedgerMark.tsx`, synced to the inline SVG favicon in `apps/web/index.html` with explicit hex fallbacks (`#0F1419` / `#1D9BF0`):

```svg
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" fill="none" aria-hidden="true">
  <path d="M4.75 5.5C4.75 4.67157 5.42157 4 6.25 4H9.5C10.3284 4 11 4.67157 11 5.5V19.25C11 20.6307 11.75 21.75 12.25 21.75V28H12C8 28 4.75 24.75 4.75 20.75V5.5Z" fill="currentColor"/>
  <path d="M27.25 5.5C27.25 4.67157 26.5784 4 25.75 4H22.5C21.6716 4 21 4.67157 21 5.5V19.25C21 20.6307 20.25 21.75 19.75 21.75V28H20C24 28 27.25 24.75 27.25 20.75V5.5Z" fill="currentColor"/>
  <rect x="13.5" y="10.25" width="5" height="5.5" rx="1.4" fill="var(--accent-brand, #1D9BF0)"/>
  <rect x="13.5" y="21.75" width="5" height="6.25" rx="1.25" fill="var(--accent-brand, #1D9BF0)"/>
</svg>
```

- Align `PublicAuthLayout.tsx` (`/login`, `/forgot-password`, `/reset-password`, `/access-required`) with the refined `LedgerMark` and `180ms` transitions while keeping mobile `/login` (`390x844`) cleanly above the fold.

## 6. Personalized Component Calibration Specs (Theme v3)
- **`RelationalNodeField` (adapted from `gravity stars.md`):** 3D `(x, y, z)` perspective-projected node constellation (`count={58}`, `~26` below `640px`), `starSize={1.35}`, `glow={1.6}`, `twinkle={0.15}`, `tint={0.18}`, `speed={0.35}`, `gravity={0.45}`, `drag={0.04}`, `connect={true}`, `connectDistance={120}`, `color="--ink-muted"`, noticeable cursor gravity + click gravity ripple, wrapped in `.academic-grid-backdrop` + `.mask-radial-fade` at `opacity-35` (Dark) / `opacity-22` (Light). Must pause off-screen (`IntersectionObserver`), pause on hidden tab (`visibilitychange`), cap `MAX_DPR = 2`, and freeze statically under `prefers-reduced-motion`.
- **`ChromaticTextReveal` (adapted from `Dia Text Animation`):** Replace 5-color rainbow with 3 Theme v3 stops `["var(--accent-brand)", "var(--slot-lab-bar, #0D9488)", "var(--ink-hero)"]`, `duration={1.0}`, `pauseDuration={3.0}`, `[contain:paint]`, invisible CSS-grid width lock (`0px` CLS), **zero blur** (`opacity` + `translateY(4px -> 0)` only), static noun under reduced motion.
- **`MetallicHeroButton` (adapted from `buttuns.md`):** Engineered obsidian-silver (Dark) / brushed daylight-steel (Light) rim + quiet X-Azure specular hover sweep; `>= 4.5:1` AA ink contrast; `6px–8px` radius; paused under reduced motion. Strictly Hero CTA only.
- **`AnnotatedText` (adapted from `annotated text.md`):** Max 1–2 marks on `/`, `variant="underline"` or `"highlight"`, `text-[var(--accent-brand)]`, seeded PRNG geometry, WAAPI triggered once via `IntersectionObserver`, `whitespace-nowrap`, static on reduced motion.
- **`AnimatedBeam` (adapted from `animaetd beam.md`):** `pathWidth={1.75}`, `pathColor="var(--border-default)"`, `gradientStartColor="var(--accent-brand)"`, `gradientStopColor="var(--slot-lab-bar, #0D9488)"`, `duration={5.2}`, `useInView` paused, vertical stack without horizontal beams below `768px`.
- **`AcademicBentoGrid`, `BentoGauge` & `MagicCard` (adapted from `cards.md`):** `BentoCard` (`bg-[var(--bg-elevated)]`, `ring-1 ring-[var(--border-default)]`, `rounded-xl`, `inset_0_1px_0_var(--highlight)`), `BentoLight` (`color-mix(in oklab, ...)` never `in oklch`), visible `MagicCard` (`mode="gradient"` border spotlight at `14%–20%` Dark / `10%–14%` Light, zero `mode="orb"`, zero `next-themes`), `BentoGauge` (48-tick radial dial, `+6°` hover rev, `@number-flow/react` `RollingNumber` readout, zero `filter: blur(...)`), `BentoChecklist` & `RollingNumber` strictly on verified facts.

## 7. Performance, Reduced-Motion & Acceptance Gates
- **Strict GPU-Only `ScrollReveal`:** Animate `transform` (`translateY(14px -> 0)`) and `opacity` ONLY (`once: true`) — **zero `filter: blur(...)` animation**.
- **Zero Unauthenticated Backend Calls:** `/` performs zero Supabase or FastAPI requests.
- **Verification Gates:** `npm --prefix apps/web run typecheck`, `test` (including `tokensContrast.test.ts` + zero-network test for `/`), and `build` exit 0; inspect Light & Dark screenshots at `1440x900`, `1024x768`, and `390x844`, plus `prefers-reduced-motion: reduce`.
- **Stop & Report** if `public/_headers` CSP blocks any font/animation or if any auth redirect guard on `/` would change.
