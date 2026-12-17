import { ArrowRight, WarningCircle } from "@phosphor-icons/react";
import { useState } from "react";
import { Link } from "react-router-dom";
import { Button } from "@/components/ui/Button";
import {
  useRoomCapacity,
  type RoomCapacityState,
  type RoomRing,
} from "@/features/admin/services/roomCapacity";
import { cn } from "@/lib/utils";

const R = 42;
const ROUND = 2 * Math.PI * R;
const GAP = 2;
const BI = "var(--chart-1)";
const TRI = "var(--chart-4)";

const num = (n: number) => n.toLocaleString("en");
const NUMBER = "font-mono-tabular font-semibold text-[var(--ink-primary)]";

/** Arcs around the ring, as shares of the whole circle. */
function Ring({ ring, isOpen }: { ring: RoomRing; isOpen: boolean }) {
  const isOver = ring.spare < 0;
  const whole = Math.max(ring.needed, ring.available, 1);
  const split = isOpen ? ring.split : null;
  const arcs = split
    ? [
        { size: split.bi, color: BI },
        { size: split.tri, color: TRI },
      ].filter((a) => a.size > 0)
    : [{ size: ring.needed, color: isOver ? "var(--sem-conflict-bar)" : BI }];
  let start = 0;
  return (
    <svg viewBox="0 0 100 100" aria-hidden="true" className="h-[104px] w-[104px]">
      <circle cx={50} cy={50} r={R} fill="none" strokeWidth={9} stroke="var(--border-subtle)" />
      {arcs.map((arc) => {
        const from = start;
        const length = (arc.size / whole) * ROUND;
        start += length;
        if (arc.size === 0) return null;
        const drawn = arcs.length > 1 ? Math.max(length - GAP, 1) : length;
        return (
          <circle
            key={arc.color}
            cx={50}
            cy={50}
            r={R}
            fill="none"
            strokeWidth={9}
            stroke={arc.color}
            strokeDasharray={`${drawn} ${ROUND}`}
            strokeDashoffset={-from}
            transform="rotate(-90 50 50)"
            className="transition-[stroke-dasharray] duration-300 motion-reduce:transition-none"
          />
        );
      })}
      <text
        x={50}
        y={51}
        textAnchor="middle"
        dominantBaseline="central"
        fontSize={19}
        fontWeight={600}
        fill="var(--ink-primary)"
        className="font-mono-tabular"
      >
        {ring.percent === null ? "–" : `${ring.percent}%`}
      </text>
    </svg>
  );
}

function RingButton({
  ring,
  isOpen,
  onToggle,
}: {
  ring: RoomRing;
  isOpen: boolean;
  onToggle: () => void;
}) {
  const isOver = ring.spare < 0;
  return (
    <button
      type="button"
      aria-expanded={isOpen}
      aria-controls="room-capacity-detail"
      data-testid={`room-ring-${ring.kind}`}
      data-over={isOver}
      onClick={onToggle}
      className={cn(
        "flex min-w-0 cursor-pointer flex-col items-center gap-2 rounded-[var(--r-control)] border px-2 py-3 text-center transition-colors duration-150 hover:bg-[var(--bg-surface)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent-brand)] motion-reduce:transition-none",
        isOpen
          ? "border-[var(--border-strong)] bg-[var(--bg-surface)]"
          : "border-transparent",
      )}
    >
      <Ring ring={ring} isOpen={isOpen} />
      <span className="text-[13px] font-semibold text-[var(--ink-primary)]">{ring.label}</span>
      <span className="font-mono-tabular text-[12px] text-[var(--ink-secondary)]">
        {`${num(ring.needed)} of ${num(ring.available)}`}
      </span>
      {isOver ? (
        <span className="inline-flex items-center gap-1 text-[12.5px] font-semibold text-[var(--sem-conflict-ink)]">
          <WarningCircle
            size={14}
            weight="fill"
            aria-hidden="true"
            className="text-[var(--sem-conflict-bar)]"
          />
          {`${num(-ring.spare)} over`}
        </span>
      ) : (
        <span className="text-[12.5px] text-[var(--ink-secondary)]">
          {ring.spare === 0 ? "None spare" : `${num(ring.spare)} spare`}
        </span>
      )}
    </button>
  );
}

function Detail({ ring }: { ring: RoomRing }) {
  const parts = ring.split
    ? [
        { label: "Bi-semester", value: ring.split.bi, color: BI },
        { label: "Tri-semester", value: ring.split.tri, color: TRI },
      ]
    : [];
  return (
    <div
      id="room-capacity-detail"
      data-testid="room-capacity-detail"
      className="space-y-2 rounded-[var(--r-control)] bg-[var(--bg-surface)] px-4 py-3 text-[12.5px] text-[var(--ink-secondary)]"
    >
      <p className="font-semibold text-[var(--ink-primary)]">{ring.label}</p>
      {parts.length > 0 && (
        <ul className="flex flex-wrap gap-x-6 gap-y-1">
          {parts.map((p) => (
            <li key={p.label} className="inline-flex items-center gap-1.5">
              <span
                aria-hidden="true"
                className="h-2.5 w-2.5 rounded-[2px]"
                style={{ background: p.color }}
              />
              <span>
                {p.label} <strong className={NUMBER}>{num(p.value)}</strong>
                {ring.needed > 0 && ` (${Math.round((p.value / ring.needed) * 100)}%)`}
              </span>
            </li>
          ))}
        </ul>
      )}
      <p>
        Open slots by room:{" "}
        <span className="font-mono-tabular text-[12px]">
          {ring.rooms.map((r) => `${r.name} (${r.slots})`).join(", ") || "no room is open"}
        </span>
      </p>
      {ring.others > 0 && (
        <p className="text-[var(--ink-muted)]">
          {`Other departments take ${num(ring.others)} more slots here. They are not in the ring.`}
        </p>
      )}
    </div>
  );
}

const LINK = "btn-secondary group !h-[32px] !px-3 !text-[12.5px] no-underline";

function Message({ state }: { state: RoomCapacityState }) {
  switch (state.status) {
    case "no-distribution":
      return (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p>No course assignments are saved yet, so there is nothing to count.</p>
          <Link to="/admin/timetable/course-assignments" className={LINK}>
            Open Course Assignments
            <ArrowRight size={13} aria-hidden="true" />
          </Link>
        </div>
      );
    case "not-counted":
      return (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p>The slots cannot be counted until the saved distribution and rules are complete.</p>
          <Link to="/admin/routine" className={LINK}>
            See the Ready Check
            <ArrowRight size={13} aria-hidden="true" />
          </Link>
        </div>
      );
    case "waiting":
      return <p>A routine is being generated. The slots are counted again when it ends.</p>;
    case "error":
      return (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-3">
          <p className="inline-flex items-start gap-2">
            <WarningCircle
              size={15}
              weight="fill"
              aria-hidden="true"
              className="mt-0.5 shrink-0 text-[var(--sem-conflict-bar)]"
            />
            <span>{`The slots could not be counted. ${state.error ?? ""}`.trim()}</span>
          </p>
          <Button variant="secondary" size="sm" onClick={state.retry}>
            Try Again
          </Button>
        </div>
      );
    default:
      return (
        <div role="status" className="space-y-3">
          <div aria-hidden="true" className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="flex justify-center py-3">
                <div className="h-[92px] w-[92px] animate-pulse rounded-full border-[9px] border-[var(--border-subtle)] motion-reduce:animate-none" />
              </div>
            ))}
          </div>
          <p>Counting the slots. The first count can take a minute or two while the engine wakes up.</p>
        </div>
      );
  }
}

/** How full each type of room is with the CSE batches of the saved distribution. */
export function RoomCapacityView({ state }: { state: RoomCapacityState }) {
  const [openKind, setOpenKind] = useState<string | null>(null);
  const { capacity } = state;
  const open = capacity?.rings.find((r) => r.kind === openKind);
  const savedOn = capacity?.savedAt ? new Date(capacity.savedAt) : null;
  return (
    <section
      aria-labelledby="room-capacity-heading"
      data-testid="room-capacity-card"
      data-state={state.status}
      className="ledger-card min-w-0 space-y-4 p-5"
    >
      <div className="space-y-0.5">
        <h2
          id="room-capacity-heading"
          className="text-[16px] font-semibold text-[var(--ink-primary)]"
        >
          Room Capacity
        </h2>
        <p className="text-[12.5px] text-[var(--ink-secondary)]">
          Weekly slots CSE batches need in the saved distribution, out of the slots open.
        </p>
        {capacity && (
          <p className="text-[11.5px] text-[var(--ink-muted)]">
            {capacity.source}
            {savedOn &&
              `, saved ${savedOn.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}`}
            {state.isUpdating && ". Updating…"}
          </p>
        )}
      </div>
      {capacity ? (
        <>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {capacity.rings.map((ring) => (
              <RingButton
                key={ring.kind}
                ring={ring}
                isOpen={ring.kind === openKind}
                onToggle={() => setOpenKind(ring.kind === openKind ? null : ring.kind)}
              />
            ))}
          </div>
          {open ? (
            <Detail ring={open} />
          ) : (
            <p id="room-capacity-detail" className="text-[12px] text-[var(--ink-muted)]">
              Select a ring to split it into bi- and tri-semester classes.
            </p>
          )}
          {capacity.otherDepartmentClasses > 0 && (
            <p className="text-[11.5px] text-[var(--ink-muted)]">
              {`Not included: ${num(capacity.otherDepartmentClasses)} classes a week for other departments, which use none of these rooms.`}
            </p>
          )}
        </>
      ) : (
        <div className="text-[12.5px] text-[var(--ink-secondary)]">
          <Message state={state} />
        </div>
      )}
    </section>
  );
}

export function RoomCapacityCard({ isDevPreview }: { isDevPreview: boolean }) {
  return <RoomCapacityView state={useRoomCapacity(isDevPreview)} />;
}
