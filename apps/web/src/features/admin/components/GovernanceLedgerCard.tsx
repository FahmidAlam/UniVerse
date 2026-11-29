import {
  ArrowRight,
  CaretRight,
  ClockCounterClockwise,
} from "@phosphor-icons/react";
import { useReducedMotion } from "motion/react";
import type { PointerEvent } from "react";
import { Link } from "react-router-dom";
import { Badge } from "@/components/ui/Badge";
import { MagicCard } from "@/components/ui/MagicCard";
import { RollingNumber } from "@/components/ui/RollingNumber";
import type { AdminDashboardCounts } from "@/features/admin/services/adminDashboardService";
import type { SchedulingGateState } from "@/features/scheduling/types";
import { isCoarsePointer } from "@/shared/lib/touch";

function formatRunTimestamp(iso: string): string {
  try {
    return new Date(iso).toLocaleString([], {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return iso;
  }
}

export interface GovernanceLedgerCardProps {
  data: AdminDashboardCounts;
  liveGates?: SchedulingGateState | null;
}

/**
 * Right-column Latest Solver Run card + dissolved hairline governance links.
 */
export function GovernanceLedgerCard({
  data,
}: GovernanceLedgerCardProps) {
  const prefersReducedMotion = useReducedMotion() ?? false;
  const run = data.latestSolverRun ?? null;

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

  const governanceLinks = [
    {
      label: "User Profiles",
      count: data.profiles,
      to: "/admin/users",
    },
    {
      label: "Whitelisted Accounts",
      count: data.whitelists ?? 0,
      to: "/admin/users",
    },
    {
      label: "Academic Resources",
      count: data.resources ?? 0,
      to: "/admin/resources",
    },
    {
      label: "Campus Broadcasts",
      count: data.notifications,
      to: "/admin/broadcast",
    },
  ] as const;

  return (
    <div className="flex flex-col gap-4">
      {/* Latest Solver Run */}
      <section aria-labelledby="latest-solver-run-heading">
        <MagicCard
          intensity="subtle"
          onPointerMove={handleSheenPointerMove}
          className="observatory-sheen p-5"
        >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2">
            <ClockCounterClockwise
              size={17}
              className="text-[var(--accent-brand)]"
              aria-hidden="true"
            />
            <h2
              id="latest-solver-run-heading"
              className="text-[14.5px] font-semibold text-[var(--ink-primary)]"
            >
              Latest Solver Run
            </h2>
          </div>

          <Link
            to="/admin/routine?tab=archive"
            className="group inline-flex items-center gap-1 text-[12px] font-medium text-[var(--accent-brand)] no-underline hover:underline"
          >
            <span>Archive</span>
            <ArrowRight
              size={12}
              aria-hidden="true"
              className="transition-transform duration-200 group-hover:translate-x-0.5 motion-reduce:transform-none"
            />
          </Link>
        </div>

        {run ? (
          <div className="mt-3 space-y-1.5 rounded-[var(--r-control)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3.5 py-3 text-[12.5px]">
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold text-[var(--ink-primary)]">
                {run.semesterLabel ?? "Recorded solver run"}
              </span>
              <Badge
                tone={run.status === "failed" ? "conflict" : "lab"}
                mono
              >
                {run.status ?? "recorded"}
              </Badge>
            </div>
            <div className="font-mono-tabular flex flex-wrap items-center justify-between gap-2 text-[11.5px] text-[var(--ink-secondary)]">
              <span>
                {run.rowCount !== null ? (
                  <>
                    <RollingNumber value={run.rowCount} /> rows
                  </>
                ) : (
                  "Row count N/A"
                )}
              </span>
              <span>{formatRunTimestamp(run.createdAt)}</span>
            </div>
          </div>
        ) : (
          <p className="mt-3 rounded-[var(--r-control)] border border-dashed border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3.5 py-3 text-[12.5px] text-[var(--ink-muted)]">
            No recorded solver run yet.
          </p>
        )}
        </MagicCard>
      </section>

      {/* Governance & Comms Dissolved Ledger */}
      <section aria-labelledby="governance-ledger-heading">
        <MagicCard
          intensity="subtle"
          onPointerMove={handleSheenPointerMove}
          className="observatory-sheen"
        >
        <div className="overflow-hidden rounded-[inherit]">
        <div className="border-b border-[var(--border-subtle)] px-5 py-3">
          <h2
            id="governance-ledger-heading"
            className="text-[14px] font-semibold text-[var(--ink-primary)]"
          >
            Governance &amp; Campus Communications
          </h2>
        </div>

        <div className="divide-y divide-[var(--border-subtle)] text-[13px]">
          {governanceLinks.map((item) => (
            <Link
              key={item.label}
              to={item.to}
              className="group flex items-center justify-between gap-3 px-5 py-3 text-[var(--ink-secondary)] no-underline transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--ink-primary)]"
            >
              <span>{item.label}</span>
              <span className="inline-flex items-center gap-2">
                <span className="font-mono-tabular font-semibold text-[var(--ink-primary)]">
                  <RollingNumber value={item.count} />
                </span>
                <CaretRight
                  size={13}
                  aria-hidden="true"
                  className="transition-transform duration-200 group-hover:translate-x-0.5 motion-reduce:transform-none"
                />
              </span>
            </Link>
          ))}
        </div>
        </div>
        </MagicCard>
      </section>
    </div>
  );
}
