import {
  ArrowRight,
  CheckCircle,
  MinusCircle,
  WarningCircle,
} from "@phosphor-icons/react";
import { useReducedMotion } from "motion/react";
import { useMemo, useState, type PointerEvent } from "react";
import { Link } from "react-router-dom";
import { MagicCard } from "@/components/ui/MagicCard";
import { RollingNumber } from "@/components/ui/RollingNumber";
import type { AdminDashboardCounts } from "@/features/admin/services/adminDashboardService";
import type { ConfiguredInputRow } from "@/features/admin/services/dashboardMetrics";
import type { SchedulingGateState } from "@/features/scheduling/types";
import { cn } from "@/lib/utils";
import { isCoarsePointer } from "@/shared/lib/touch";

type InputsFilter = "all" | "needs-setup" | "ready";

export function buildConfiguredInputRows(
  data: AdminDashboardCounts,
): ConfiguredInputRow[] {
  return [
    {
      id: "rooms",
      step: "01",
      title: "Room & Lab Pools",
      description:
        "Lecture rooms, gallery rooms, computing labs, and shared lab scheduling windows.",
      count: data.timetableRooms,
      countLabel: `${data.timetableRooms} configured`,
      status: data.timetableRooms > 0 ? "present" : "missing",
      ready: data.timetableRooms > 0,
      actionLabel: "Configure Rooms",
      actionTo: "/admin/timetable/rooms",
    },
    {
      id: "faculty",
      step: "02",
      title: "Faculty Roster & Off-Day Bounds",
      description:
        "Instructor acronyms, designations, permanent weekly off-days, and active status.",
      count: data.timetableFaculty,
      countLabel: `${data.timetableFaculty} configured`,
      status:
        data.timetableFaculty === 0
          ? "missing"
          : (data.r7AdvisoryCount ?? 0) > 0
            ? "advisory"
            : "present",
      ready: data.timetableFaculty > 0,
      actionLabel: "Manage Faculty",
      actionTo: "/admin/timetable/faculty",
    },
    {
      id: "eligibility",
      step: "03",
      title: "Course Eligibility & Time Grid",
      description:
        "Approved instructor-to-course assignments and active period grid rules.",
      count: data.timetableCourseEligibility,
      countLabel: `${data.timetableCourseEligibility} eligibility records`,
      status: data.timetableCourseEligibility > 0 ? "present" : "advisory",
      ready: data.timetableCourseEligibility > 0,
      actionLabel: "Set Eligibility",
      actionTo: "/admin/timetable/course-eligibility",
    },
    {
      id: "routine",
      step: "04",
      title: "Active Routine & Publication",
      description:
        "Published weekly class allocations synchronized to student and faculty mobile apps.",
      count: data.routines,
      countLabel: `${data.routines} active slots`,
      status: data.routines > 0 ? "present" : "missing",
      ready: data.routines > 0,
      actionLabel: "Open Operations",
      actionTo: "/admin/routine",
    },
  ];
}

export interface ConfiguredInputsPipelineProps {
  data: AdminDashboardCounts;
  liveGates?: SchedulingGateState | null;
}

/**
 * Dissolved hairline 4-layer baseline catalog pipeline strictly titled
 * "Configured Inputs Present" (presence only — clarifies preflight & workbench
 * validation runs separately). Uses semantic Phosphor icons only (zero
 * unchecked boxes) and full-contrast action links at rest.
 */
export function ConfiguredInputsPipeline({
  data,
}: ConfiguredInputsPipelineProps) {
  const prefersReducedMotion = useReducedMotion() ?? false;
  const [filter, setFilter] = useState<InputsFilter>("all");
  const rows = useMemo(() => buildConfiguredInputRows(data), [data]);

  const handleSheenPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (prefersReducedMotion || isCoarsePointer() || event.pointerType !== "mouse") {
      return;
    }
    const rect = event.currentTarget.getBoundingClientRect();
    event.currentTarget.style.setProperty(
      "--mx",
      `${Math.round(event.clientX - rect.left)}px`,
    );
    event.currentTarget.style.setProperty(
      "--my",
      `${Math.round(event.clientY - rect.top)}px`,
    );
  };

  const presentCount = rows.filter((r) => r.ready).length;
  const needsSetupCount = rows.length - presentCount;

  const visibleRows = useMemo(() => {
    if (filter === "ready") return rows.filter((r) => r.ready);
    if (filter === "needs-setup") return rows.filter((r) => !r.ready);
    return rows;
  }, [filter, rows]);

  return (
    <section aria-labelledby="configured-inputs-heading">
      <MagicCard
        intensity="subtle"
        onPointerMove={handleSheenPointerMove}
        className="observatory-sheen"
      >
        <div className="overflow-hidden rounded-[inherit]">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--border-subtle)] px-5 py-4">
        <div>
          <div className="flex flex-wrap items-center gap-2.5">
            <h2
              id="configured-inputs-heading"
              className="text-[15.5px] font-semibold tracking-[-0.015em] text-[var(--ink-primary)]"
            >
              Configured Inputs Present
            </h2>
            <span className="font-mono-tabular text-[12px] text-[var(--ink-muted)]">
              <RollingNumber value={presentCount} /> of 4 baseline categories present
            </span>
          </div>
          <p className="mt-1 text-[12px] leading-[1.5] text-[var(--ink-secondary)]">
            Catalog presence check only — full clash, faculty import, and
            room-pool validation runs in Routine Operations preflight and the
            Committee Scheduling Workbench.
          </p>
        </div>

        <div
          role="group"
          aria-label="Filter configured baseline inputs"
          className="flex flex-wrap items-center gap-1.5"
        >
          {(
            [
              { key: "all", label: `All (${rows.length})` },
              { key: "needs-setup", label: `Needs Setup (${needsSetupCount})` },
              { key: "ready", label: `Ready (${presentCount})` },
            ] as const
          ).map((opt) => {
            const active = filter === opt.key;
            return (
              <button
                key={opt.key}
                type="button"
                aria-pressed={active}
                onClick={() => setFilter(opt.key)}
                className={cn(
                  "h-[30px] cursor-pointer rounded-[6px] border px-2.5 font-mono-tabular text-[11.5px] transition-colors whitespace-nowrap",
                  active
                    ? "border-[var(--accent-brand)] bg-[var(--accent-brand-soft)] font-semibold text-[var(--accent-brand)]"
                    : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--ink-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--ink-primary)]",
                )}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
      </div>

      {visibleRows.length === 0 ? (
        <div
          data-testid="readiness-filter-empty"
          className="flex flex-wrap items-center justify-between gap-3 px-5 py-6 text-[13px] text-[var(--ink-secondary)]"
        >
          <span>No baseline categories match the selected filter.</span>
          <button
            type="button"
            onClick={() => setFilter("all")}
            className="btn-secondary !h-[32px] !px-3 !text-[12px]"
          >
            Clear Filter
          </button>
        </div>
      ) : (
        <div className="divide-y divide-[var(--border-subtle)]">
          {visibleRows.map((row) => (
            <div
              key={row.step}
              className="grid grid-cols-[24px_22px_minmax(0,1fr)_auto] items-center gap-3 px-5 py-3.5 transition-colors hover:bg-[var(--surface-hover)] sm:grid-cols-[24px_22px_minmax(0,1fr)_160px_146px]"
            >
              <span className="font-mono-tabular text-[12px] text-[var(--ink-muted)]">
                {row.step}
              </span>

              {row.status === "present" ? (
                <CheckCircle
                  size={18}
                  weight="fill"
                  className="text-[var(--sem-lab-bar)]"
                  aria-label="Present"
                />
              ) : row.status === "advisory" ? (
                <WarningCircle
                  size={18}
                  weight="fill"
                  className="text-[var(--sem-joint-bar)]"
                  aria-label="Advisory"
                />
              ) : (
                <MinusCircle
                  size={18}
                  className="text-[var(--sem-conflict-bar)]"
                  aria-label="Missing"
                />
              )}

              <div className="min-w-0">
                <div className="text-[13.5px] font-semibold text-[var(--ink-primary)]">
                  {row.title}
                </div>
                <div className="line-clamp-2 text-[12px] leading-snug text-[var(--ink-secondary)] sm:truncate">
                  {row.description}
                </div>
              </div>

              <div
                className="font-mono-tabular text-right text-[12px] font-medium whitespace-nowrap"
                style={{
                  color:
                    row.status === "present"
                      ? "var(--sem-lab-ink)"
                      : row.status === "advisory"
                        ? "var(--sem-joint-ink)"
                        : "var(--sem-conflict-ink)",
                }}
              >
                <RollingNumber value={row.count} />{" "}
                {row.id === "eligibility"
                  ? "eligibility records"
                  : row.id === "routine"
                    ? "active slots"
                    : "configured"}
              </div>

              <div className="col-span-4 flex justify-end sm:col-span-1">
                <Link
                  to={row.actionTo}
                  className="btn-secondary group !h-[32px] !px-3 !text-[12px] no-underline"
                >
                  <span>{row.actionLabel}</span>
                </Link>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Cleanly Separated Committee Scheduling Workbench Footer */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] px-5 py-3 text-[12px]">
        <span className="text-[var(--ink-secondary)]">
          Committee Scheduling Workbench — Manage course distributions and scheduling policies
        </span>

        <Link
          to="/admin/scheduling"
          className="group inline-flex items-center gap-1 font-medium text-[var(--accent-brand)] no-underline hover:underline"
        >
          <span>Open Workbench</span>
          <ArrowRight
            size={12}
            aria-hidden="true"
            className="transition-transform duration-200 group-hover:translate-x-0.5 motion-reduce:transform-none"
          />
        </Link>
      </div>
        </div>
      </MagicCard>
    </section>
  );
}
