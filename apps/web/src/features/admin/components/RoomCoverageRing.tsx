import { BentoGauge } from "@/components/ui/BentoGauge";
import { RollingNumber } from "@/components/ui/RollingNumber";
import { cn } from "@/lib/utils";

export interface RoomCoverageRingProps {
  distinctNonTbaRooms: number;
  roomsCount: number;
  coveragePct: number | null;
  className?: string;
}

/**
 * Compact Theme v3 BentoGauge Room Coverage indicator (presence >= 1x in
 * active routine vs. configured rooms). Never labeled Utilization or Capacity
 * Utilization.
 */
export function RoomCoverageRing({
  distinctNonTbaRooms,
  roomsCount,
  coveragePct,
  className,
}: RoomCoverageRingProps) {
  const hasCatalog = roomsCount > 0 && coveragePct !== null;
  const subCaption = hasCatalog
    ? `${distinctNonTbaRooms} of ${roomsCount} rooms assigned >= 1×`
    : `${distinctNonTbaRooms} distinct rooms in active routine`;

  return (
    <div
      data-testid="room-coverage-ring"
      className={cn("flex flex-col items-start gap-4 sm:flex-row sm:items-center", className)}
    >
      <BentoGauge
        size="compact"
        value={hasCatalog ? coveragePct : null}
        max={100}
        unit="%"
        label="Room Coverage"
        subCaption={subCaption}
        accentColor={hasCatalog ? "var(--accent-brand)" : "var(--ink-muted)"}
        className="shrink-0 self-center sm:self-auto"
      />

      <div className="min-w-0 space-y-1.5">
        <span className="font-mono-tabular inline-flex items-center gap-1.5 rounded-[var(--r-pill)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-0.5 text-[11px] font-medium text-[var(--ink-secondary)]">
          <span
            aria-hidden="true"
            className={cn(
              "h-1.5 w-1.5 rounded-full",
              hasCatalog ? "bg-[var(--accent-brand)]" : "bg-[var(--ink-muted)]",
            )}
          />
          {hasCatalog ? "Catalog presence active" : "Room catalog missing"}
        </span>

        <p className="text-[12px] leading-[1.5] text-[var(--ink-secondary)]">
          Catalog presence only (
          <RollingNumber
            value={distinctNonTbaRooms}
            className="font-semibold text-[var(--ink-primary)]"
          />{" "}
          non-TBA {distinctNonTbaRooms === 1 ? "room" : "rooms"} used at least
          once) — distinct from hourly slot capacity.
        </p>
      </div>
    </div>
  );
}
