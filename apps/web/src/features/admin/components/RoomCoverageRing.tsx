import { CheckCircle, WarningCircle } from "@phosphor-icons/react";
import { BentoGauge } from "@/components/ui/BentoGauge";
import { RollingNumber } from "@/components/ui/RollingNumber";
import {
  deriveSchedulingHealth,
  type SchedulingHealthSummary,
} from "@/features/admin/services/dashboardMetrics";
import { cn } from "@/lib/utils";

export interface RoomCoverageRingProps {
  distinctNonTbaRooms: number;
  roomsCount: number;
  coveragePct: number | null;
  schedulingHealth?: SchedulingHealthSummary | null;
  className?: string;
}

/**
 * Compact Theme v3 BentoGauge Scheduling Health instrument combining verified
 * room-pool coverage, configured room-slot load, unassigned (TBA) entries, and
 * live routine/policy constraint signals.
 */
export function RoomCoverageRing({
  distinctNonTbaRooms,
  roomsCount,
  coveragePct,
  schedulingHealth,
  className,
}: RoomCoverageRingProps) {
  const health: SchedulingHealthSummary =
    schedulingHealth ??
    deriveSchedulingHealth({
      fallbackCounts: {
        activeEntriesCount: distinctNonTbaRooms > 0 ? distinctNonTbaRooms : 0,
        distinctNonTbaRooms,
        activeRoomsCount: roomsCount,
        tbaRoomEntriesCount: 0,
        roomCoveragePct: coveragePct,
      },
    });

  const accentColor =
    health.status === "healthy"
      ? "var(--sem-lab-bar)"
      : health.status === "constrained"
        ? "var(--sem-joint-bar)"
        : health.status === "degraded"
          ? "var(--sem-conflict-bar)"
          : "var(--ink-muted)";

  const dotClass =
    health.status === "healthy"
      ? "bg-[var(--sem-lab-bar)]"
      : health.status === "constrained"
        ? "bg-[var(--sem-joint-bar)]"
        : health.status === "degraded"
          ? "bg-[var(--sem-conflict-bar)]"
          : "bg-[var(--ink-muted)]";

  const hasCatalog = health.activeRoomsCount > 0 && health.roomCoveragePct !== null;

  return (
    <div
      data-testid="room-coverage-ring"
      data-health-status={health.status}
      className={cn("space-y-4", className)}
    >
      <div className="flex flex-col items-start gap-4 sm:flex-row sm:items-center">
        <BentoGauge
          size="compact"
          value={health.score}
          max={100}
          unit="%"
          label="Scheduling Health"
          subCaption={health.statusLabel}
          accentColor={accentColor}
          className="shrink-0 self-center sm:self-auto"
        />

        <div className="min-w-0 flex-1 space-y-2">
          <span
            data-testid="scheduling-health-status-pill"
            className="font-mono-tabular inline-flex items-center gap-1.5 rounded-[var(--r-pill)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-0.5 text-[11px] font-medium text-[var(--ink-secondary)]"
          >
            <span
              aria-hidden="true"
              className={cn("h-1.5 w-1.5 rounded-full", dotClass)}
            />
            {health.statusLabel}
          </span>

          <p className="text-[12px] leading-[1.5] text-[var(--ink-secondary)]">
            {health.headline}
          </p>

          {/* Compact verified sub-metrics: Room Coverage & Slot Load */}
          <div className="grid grid-cols-2 gap-2 pt-0.5">
            <div className="rounded-[var(--r-control)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5">
              <div className="text-[10.5px] font-medium text-[var(--ink-muted)]">
                Room Coverage
              </div>
              <div className="font-mono-tabular mt-0.5 text-[12px] font-semibold text-[var(--ink-primary)]">
                {hasCatalog ? (
                  <>
                    <RollingNumber value={health.distinctNonTbaRooms} /> /{" "}
                    {health.activeRoomsCount}{" "}
                    <span className="font-normal text-[var(--ink-secondary)]">
                      ({health.roomCoveragePct}%)
                    </span>
                  </>
                ) : (
                  <span>—</span>
                )}
              </div>
            </div>

            <div className="rounded-[var(--r-control)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5">
              <div className="text-[10.5px] font-medium text-[var(--ink-muted)]">
                Room-Slot Load
              </div>
              <div className="font-mono-tabular mt-0.5 text-[12px] font-semibold text-[var(--ink-primary)]">
                {health.slotLoadPct !== null ? (
                  <>
                    <RollingNumber value={health.slotLoadPct} suffix="%" />
                    {health.peakSlotPressurePct !== null && (
                      <span className="ml-1 font-normal text-[var(--ink-secondary)]">
                        (pk {health.peakSlotPressurePct}%)
                      </span>
                    )}
                  </>
                ) : (
                  <span>—</span>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Verifiable Health Signals Breakdown */}
      {health.signals.length > 0 && (
        <ul
          data-testid="scheduling-health-signals"
          className="divide-y divide-[var(--border-subtle)] rounded-[var(--r-control)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[11.5px]"
        >
          {health.signals.slice(0, 3).map((sig) => (
            <li
              key={sig.id}
              className="flex items-start gap-2 px-3 py-2 text-[var(--ink-secondary)]"
            >
              {sig.severity === "ok" ? (
                <CheckCircle
                  size={14}
                  weight="fill"
                  aria-hidden="true"
                  className="mt-0.5 shrink-0 text-[var(--sem-lab-bar)]"
                />
              ) : (
                <WarningCircle
                  size={14}
                  weight="fill"
                  aria-hidden="true"
                  className={cn(
                    "mt-0.5 shrink-0",
                    sig.severity === "critical"
                      ? "text-[var(--sem-conflict-bar)]"
                      : "text-[var(--sem-joint-bar)]",
                  )}
                />
              )}
              <div className="min-w-0 leading-[1.4]">
                <span className="font-medium text-[var(--ink-primary)]">
                  {sig.label}:
                </span>{" "}
                <span>{sig.detail}</span>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
