import {
  ArrowRight,
  ArrowsClockwise,
  Buildings,
  CalendarCheck,
  ChalkboardTeacher,
  ListChecks,
} from "@phosphor-icons/react";
import { useReducedMotion } from "motion/react";
import { useEffect, useRef, useState, type PointerEvent, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { MagicCard } from "@/components/ui/MagicCard";
import { RollingNumber } from "@/components/ui/RollingNumber";
import { StatefulButton, type StatefulButtonState } from "@/components/ui/StatefulButton";
import type { AdminDashboardCounts } from "@/features/admin/services/adminDashboardService";
import { cn } from "@/lib/utils";
import { isCoarsePointer } from "@/shared/lib/touch";

function formatClock(iso: string): string {
  try {
    return new Date(iso).toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
  } catch {
    return "--:--:--";
  }
}

export interface DashboardCommandHeroProps {
  data: AdminDashboardCounts;
  hasWarning: boolean;
  hasError?: boolean;
  isFetching: boolean;
  refreshState?: StatefulButtonState;
  engineBadge?: ReactNode;
  onRefresh: () => void;
}

/**
 * Elevated Theme v3 Observatory Command Hero with smooth `@property`
 * `.state-tone-surface` border/glow morphing, fine-pointer radial sheen, live
 * EngineHealthBadge, StatefulButton Refresh, primary CTA, and 4 tactile
 * MagicCard KPI links driven by RollingNumber.
 */
export function DashboardCommandHero({
  data,
  hasWarning,
  hasError = false,
  isFetching,
  refreshState,
  engineBadge,
  onRefresh,
}: DashboardCommandHeroProps) {
  const heroRef = useRef<HTMLElement | null>(null);
  const prefersReducedMotion = useReducedMotion() ?? false;
  const [buttonState, setButtonState] = useState<StatefulButtonState>("idle");
  const prevFetchingRef = useRef(isFetching);

  useEffect(() => {
    if (refreshState) {
      setButtonState(refreshState);
      return;
    }
    if (isFetching) {
      setButtonState("loading");
    } else if (prevFetchingRef.current && !isFetching) {
      setButtonState("success");
      const id = window.setTimeout(() => setButtonState("idle"), 1400);
      prevFetchingRef.current = isFetching;
      return () => window.clearTimeout(id);
    }
    prevFetchingRef.current = isFetching;
  }, [isFetching, refreshState]);

  const handlePointerMove = (event: PointerEvent<HTMLElement>) => {
    if (prefersReducedMotion || isCoarsePointer() || event.pointerType !== "mouse") {
      return;
    }
    const el = heroRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    el.style.setProperty("--mx", `${Math.round(event.clientX - rect.left)}px`);
    el.style.setProperty("--my", `${Math.round(event.clientY - rect.top)}px`);
  };

  const activeRoutineEntries = data.activeRoutineEntries ?? data.routines;

  const kpiItems = [
    {
      label: "Active Routine Entries",
      value: activeRoutineEntries,
      sub: data.activeVersionLabel ?? "No active routine",
      to: "/admin/routine",
      icon: CalendarCheck,
    },
    {
      label: "Configured Faculty",
      value: data.timetableFaculty,
      sub:
        (data.r7AdvisoryCount ?? 0) > 0
          ? `${data.r7AdvisoryCount} off-day ${data.r7AdvisoryCount === 1 ? "advisory" : "advisories"}`
          : "Instructor catalog rows",
      to: "/admin/timetable/faculty",
      icon: ChalkboardTeacher,
    },
    {
      label: "Configured Rooms",
      value: data.timetableRooms,
      sub:
        data.timetableRooms > 0
          ? `${data.distinctNonTbaRooms ?? 0} assigned >= 1×`
          : "Room & lab catalog rows",
      to: "/admin/timetable/rooms",
      icon: Buildings,
    },
    {
      label: "Course Eligibility Rules",
      value: data.timetableCourseEligibility,
      sub: "Approved faculty-course links",
      to: "/admin/timetable/course-eligibility",
      icon: ListChecks,
    },
  ] as const;

  const heroTone = hasError ? "conflict" : hasWarning ? "warning" : "healthy";

  return (
    <section
      ref={heroRef}
      aria-labelledby="dashboard-command-heading"
      data-tone={heroTone}
      onPointerMove={handlePointerMove}
      className="state-tone-surface dashboard-hero-sheen relative overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-5 shadow-[var(--highlight-top),var(--shadow-sheet)]"
      style={{
        borderColor: hasError || hasWarning ? "var(--tone-rim)" : undefined,
      }}
    >
      {/* Smooth @property state-tone atmospheric rim glow (X-Azure / Amber / Crimson) */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 h-[120px]"
        style={{
          background:
            "radial-gradient(75% 100% at 50% 0%, var(--tone-glow), transparent 72%)",
        }}
      />

      <div className="relative z-10 flex flex-col gap-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0 space-y-2">
            <div className="flex flex-wrap items-center gap-2.5">
              <h1
                id="dashboard-command-heading"
                className="text-[22px] font-semibold leading-[1.2] tracking-[-0.02em] text-[var(--ink-hero)] sm:text-[24px]"
              >
                Command Dashboard
              </h1>

              {/* Active Version dot-pill */}
              <span
                data-testid="dashboard-active-version-pill"
                className="inline-flex items-center gap-1.5 rounded-[var(--r-pill)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1 text-[12px] font-medium text-[var(--ink-primary)]"
              >
                <span
                  aria-hidden="true"
                  className={cn(
                    "h-2 w-2 rounded-full",
                    data.activeVersionLabel
                      ? "bg-[var(--sem-lab-bar)]"
                      : "bg-[var(--ink-muted)]",
                  )}
                />
                <span className="font-mono-tabular">
                  {data.activeVersionLabel ?? "No active routine"}
                </span>
              </span>

              {engineBadge ?? (
                <div className="inline-flex h-[34px] items-center gap-2 rounded-[var(--r-control)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 text-[12px] text-[var(--ink-secondary)]">
                  <span
                    className="h-2 w-2 rounded-full bg-[var(--accent-brand)]"
                    aria-hidden="true"
                  />
                  <span className="font-mono-tabular whitespace-nowrap">
                    {data.source === "dev-preview"
                      ? "Engine · Preview"
                      : "Engine · Live"}
                  </span>
                </div>
              )}
            </div>

            <p className="text-[13px] text-[var(--ink-secondary)]">
              Departmental routine telemetry and baseline configuration derived
              directly from live database records.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <span className="font-mono-tabular text-[12px] text-[var(--ink-muted)]">
              Last checked {formatClock(data.checkedAt)}
            </span>

            <StatefulButton
              variant="secondary"
              size="md"
              state={buttonState}
              loadingText="Refreshing..."
              successText="Updated"
              errorText="Retry"
              idleIcon={
                <ArrowsClockwise
                  size={14}
                  aria-hidden="true"
                  className="icon-action-settings"
                />
              }
              className="group"
              onClick={onRefresh}
              data-testid="dashboard-refresh-btn"
            >
              Refresh
            </StatefulButton>

            <Link
              to="/admin/routine"
              className="btn-primary group !h-[36px] !px-4 !text-[13px] no-underline"
            >
              <span>Open Routine Operations</span>
              <ArrowRight
                size={14}
                aria-hidden="true"
                className="transition-transform duration-200 group-hover:translate-x-0.5 motion-reduce:transform-none"
              />
            </Link>
          </div>
        </div>

        {/* 4-Card Tactile MagicCard KPI Strip (Zero Duplication Elsewhere on Page) */}
        <div
          data-testid="dashboard-kpi-strip"
          className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4"
        >
          {kpiItems.map((item) => {
            const Icon = item.icon;
            return (
              <MagicCard
                key={item.label}
                intensity="subtle"
                className="bg-[var(--bg-surface)] shadow-none"
              >
                <Link
                  to={item.to}
                  className="group flex h-full flex-col justify-between gap-2 px-4 py-3.5 no-underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] rounded-[inherit]"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[12px] font-medium text-[var(--ink-secondary)]">
                      {item.label}
                    </span>
                    <Icon
                      size={15}
                      weight="duotone"
                      aria-hidden="true"
                      className="shrink-0 text-[var(--ink-muted)] transition-colors duration-200 group-hover:text-[var(--accent-brand)]"
                    />
                  </div>
                  <div className="text-[24px] font-semibold tracking-[-0.02em] text-[var(--ink-hero)]">
                    <RollingNumber value={item.value} />
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono-tabular truncate text-[11.5px] text-[var(--ink-muted)]">
                      {item.sub}
                    </span>
                    <ArrowRight
                      size={12}
                      aria-hidden="true"
                      className="shrink-0 text-[var(--ink-muted)] transition-transform duration-200 group-hover:translate-x-0.5 group-hover:text-[var(--accent-brand)] motion-reduce:transform-none"
                    />
                  </div>
                </Link>
              </MagicCard>
            );
          })}
        </div>
      </div>
    </section>
  );
}
