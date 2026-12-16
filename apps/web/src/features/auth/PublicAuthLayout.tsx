import {
  ArrowLeft,
  Circuitry,
  DeviceMobile,
  Globe,
  ShieldCheck,
} from "@phosphor-icons/react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useCallback, useState } from "react";
import { Link, Outlet, useLocation } from "react-router-dom";
import { RelationalNodeField } from "@/features/onboarding/components/RelationalNodeField";
import { MagicCard } from "@/components/ui/MagicCard";
import { BrandWordmark, LedgerMark } from "@/shared/components/LedgerMark";
import { EASE_OUT } from "@/shared/motion/tokens";
import { ThemeSwitcher } from "@/shared/theme/ThemeSwitcher";

/* ---------- Interactive 3-Stage Console Schematic (purely client-side) ---------- */

interface StageEntry {
  id: string;
  num: string;
  label: string;
  Icon: typeof ShieldCheck;
  detail: string;
}

const STAGES: StageEntry[] = [
  {
    id: "catalog",
    num: "01",
    label: "Catalog & Off-Day Policy",
    Icon: ShieldCheck,
    detail: "20/20 Checks · Friday Jummah Protected · Off-Days Enforced",
  },
  {
    id: "validation",
    num: "02",
    label: "Automated Schedule Validation",
    Icon: Circuitry,
    detail: "Zero Clashes · Zero Double-Bookings · Committee Verified",
  },
  {
    id: "sync",
    num: "03",
    label: "Campus Web & Mobile Sync",
    Icon: Globe,
    detail: "Admin Console · Android & iOS · Real-Time Publish",
  },
];

function InteractiveStagePanel() {
  const [activeStage, setActiveStage] = useState("catalog");
  const prefersReducedMotion = useReducedMotion() ?? false;

  const activeEntry = STAGES.find((s) => s.id === activeStage) ?? STAGES[0]!;

  return (
    <div className="flex flex-col gap-1" role="list" aria-label="Console architecture stages">
      {STAGES.map((stage) => {
        const isActive = stage.id === activeStage;
        return (
          <button
            key={stage.id}
            type="button"
            role="listitem"
            onClick={() => setActiveStage(stage.id)}
            onMouseEnter={() => setActiveStage(stage.id)}
            className="group relative flex items-center gap-3 rounded-[var(--r-control)] px-3 py-2.5 text-left transition-colors hover:bg-[color-mix(in_oklab,var(--bg-raised)_50%,transparent)]"
          >
            {/* Active meridian bar */}
            {isActive && (
              <motion.span
                layoutId="auth-stage-meridian"
                transition={prefersReducedMotion ? { duration: 0 } : { type: "spring", stiffness: 380, damping: 34, mass: 0.6 }}
                className="absolute bottom-2 left-0 top-2 w-[3px] rounded-r-[3px] bg-[var(--accent-brand)]"
                aria-hidden="true"
              />
            )}
            <span
              className={`font-mono-tabular text-[11px] font-semibold ${isActive ? "text-[var(--accent-brand)]" : "text-[var(--ink-muted)]"}`}
            >
              {stage.num}
            </span>
            <stage.Icon
              size={16}
              aria-hidden="true"
              className={`shrink-0 ${isActive ? "text-[var(--accent-brand)]" : "text-[var(--ink-muted)]"}`}
            />
            <span
              className={`text-[12.5px] ${isActive ? "font-semibold text-[var(--ink-primary)]" : "font-medium text-[var(--ink-secondary)]"}`}
            >
              {stage.label}
            </span>
          </button>
        );
      })}
      {/* Mini status preview */}
      <div className="mt-1 rounded-[var(--r-control)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2">
        <AnimatePresence mode="wait" initial={false}>
          <motion.p
            key={activeEntry.id}
            initial={prefersReducedMotion ? false : { opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={prefersReducedMotion ? undefined : { opacity: 0, y: -4 }}
            transition={{ duration: 0.15, ease: EASE_OUT }}
            className="font-mono-tabular text-[11px] font-medium text-[var(--ink-secondary)]"
          >
            {activeEntry.detail}
          </motion.p>
        </AnimatePresence>
      </div>
    </div>
  );
}

/* ---------- Layout ---------- */

export function PublicAuthLayout() {
  const location = useLocation();
  const prefersReducedMotion = useReducedMotion() ?? false;
  const isLanding = location.pathname === "/";
  const isWarningRoute = location.pathname === "/access-required";

  const handleSheenMove = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      const rect = e.currentTarget.getBoundingClientRect();
      const el = e.currentTarget as HTMLElement;
      el.style.setProperty("--mx", `${((e.clientX - rect.left) / rect.width) * 100}%`);
      el.style.setProperty("--my", `${((e.clientY - rect.top) / rect.height) * 100}%`);
    },
    [],
  );

  if (isLanding) {
    return <Outlet />;
  }

  return (
    <div className="relative flex min-h-dvh flex-col bg-[var(--bg-surface)] text-[var(--ink-primary)]">
      {/* Ambient RelationalNodeField backdrop (calmer auth preset) */}
      <div
        className="pointer-events-none absolute inset-0 overflow-hidden"
        aria-hidden="true"
      >
        <RelationalNodeField
          count={38}
          connectDistance={110}
          className="!opacity-[0.22] dark:!opacity-[0.30]"
        />
      </div>

      {/* Cohesive Translucent Masthead */}
      <header className="sticky top-0 z-30 border-b border-[var(--border-subtle)] bg-[color-mix(in_oklab,var(--bg-surface)_90%,transparent)] backdrop-blur-[12px]">
        <div className="mx-auto flex h-[56px] max-w-[1200px] items-center justify-between gap-3 px-4 sm:h-[60px] sm:px-6 lg:px-8">
          <Link
            to="/"
            className="flex min-w-0 items-center gap-2.5 text-[var(--ink-hero)] no-underline"
          >
            <LedgerMark size={24} />
            <BrandWordmark />
            <span className="hidden whitespace-nowrap border-l border-[var(--border-subtle)] pl-2.5 text-[12px] text-[var(--ink-secondary)] sm:inline">
              Leading University · CSE
            </span>
          </Link>

          <nav
            aria-label="Primary public navigation"
            className="flex shrink-0 items-center gap-3 sm:gap-4"
          >
            <ThemeSwitcher variant="glass-segmented" />
            <Link
              to="/"
              className="btn-secondary group !h-[34px] !px-3 !text-[12.5px] no-underline"
            >
              <ArrowLeft
                size={14}
                aria-hidden="true"
                className="transition-transform duration-150 ease-out group-hover:-translate-x-0.5 motion-reduce:transition-none"
              />
              <span className="hidden sm:inline">Back to Home</span>
              <span className="sm:hidden">Home</span>
            </Link>
          </nav>
        </div>
      </header>

      {/* Main Content */}
      <main className="relative z-10 flex flex-1 flex-col">
        <div className="mx-auto flex w-full max-w-[1160px] flex-1 items-start px-4 py-6 sm:px-6 lg:items-center lg:py-12">
          <div className="grid w-full grid-cols-1 items-start gap-6 lg:grid-cols-[minmax(0,1.17fr)_minmax(380px,1fr)] lg:gap-10">
            {/* Left — Institutional Showcase Panel (desktop left / mobile below form) */}
            <section
              aria-label="Departmental administration context"
              className="order-2 lg:order-1"
            >
              <MagicCard
                intensity="subtle"
                onPointerMove={handleSheenMove}
                className="observatory-sheen state-tone-surface flex flex-col gap-5 p-6 sm:p-7"
                data-tone={isWarningRoute ? "warning" : "healthy"}
              >
                <div>
                  <p className="text-[12px] font-semibold tracking-[0.04em] text-[var(--ink-muted)] uppercase">
                    Leading University · Department of CSE
                  </p>
                  <h2 className="mt-2 font-serif-editorial text-[24px] font-semibold leading-[1.18] tracking-[-0.02em] text-[var(--ink-primary)] sm:text-[26px]">
                    Routine Committee Operations Console
                  </h2>
                  <p className="mt-2.5 max-w-[50ch] text-[14px] leading-[1.6] text-[var(--ink-secondary)]">
                    Authorized administrators manage room inventory, faculty
                    off-day policies, course eligibility mappings, and semester
                    schedule publications from this console.
                  </p>
                </div>

                {/* Interactive 3-Stage Console Schematic */}
                <InteractiveStagePanel />

                {/* Mobile companion strip — dissolved hairline top instead of nested box */}
                <div className="border-t border-[var(--border-subtle)] pt-4">
                  <div className="flex items-center gap-2.5">
                    <DeviceMobile
                      size={16}
                      className="shrink-0 text-[var(--accent-brand)]"
                      aria-hidden="true"
                    />
                    <p className="text-[12.5px] leading-[1.45] text-[var(--ink-secondary)]">
                      <span className="font-semibold text-[var(--ink-primary)]">
                        Students & Teachers:
                      </span>{" "}
                      UniVerse Mobile for Android & iOS
                    </p>
                  </div>
                </div>
              </MagicCard>
            </section>

            {/* Right — Elevated Auth Card (renders ABOVE THE FOLD on mobile) */}
            <aside
              aria-label="Administrator authentication"
              className="order-1 mx-auto w-full max-w-[440px] lg:order-2"
            >
              <AnimatePresence mode="wait" initial={false}>
                <motion.div
                  key={location.pathname}
                  initial={
                    prefersReducedMotion
                      ? false
                      : { opacity: 0, y: 8 }
                  }
                  animate={{ opacity: 1, y: 0 }}
                  exit={
                    prefersReducedMotion
                      ? undefined
                      : {
                          opacity: 0,
                          y: -6,
                          transition: { duration: 0.14, ease: [0.4, 0, 1, 1] },
                        }
                  }
                  transition={{ duration: 0.18, ease: EASE_OUT }}
                >
                  <Outlet />
                </motion.div>
              </AnimatePresence>
            </aside>
          </div>
        </div>
      </main>
    </div>
  );
}
