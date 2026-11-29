import {
  BookOpen,
  Buildings,
  CalendarCheck,
  CheckCircle,
  Users,
} from "@phosphor-icons/react";
import { motion, useReducedMotion } from "motion/react";
import { useState, type PointerEvent } from "react";
import { AnimatedTabs } from "@/components/ui/AnimatedTabs";
import { cn } from "@/lib/utils";
import { SPRING_LAYOUT } from "@/shared/motion/tokens";

type ConvergenceMode = "scattered" | "coordinated";

interface DomainItem {
  id: string;
  title: string;
  scatteredTag: string;
  coordinatedNote: string;
  coordinateTag: string;
  offsetX: number;
  offsetY: number;
  Icon: typeof BookOpen;
}

const DOMAINS: readonly DomainItem[] = [
  {
    id: "offerings",
    title: "Course Offerings",
    scatteredTag: "Spreadsheet v4",
    coordinatedNote: "Balanced theory & lab hours",
    coordinateTag: "01 · LOAD",
    offsetX: -14,
    offsetY: -3,
    Icon: BookOpen,
  },
  {
    id: "instructors",
    title: "Instructor Availability",
    scatteredTag: "Email threads",
    coordinatedNote: "Weekly off-days respected",
    coordinateTag: "02 · STAFF",
    offsetX: 16,
    offsetY: 2,
    Icon: Users,
  },
  {
    id: "rooms",
    title: "Classrooms & Labs",
    scatteredTag: "Shared sheet",
    coordinatedNote: "Capacity & lab pools matched",
    coordinateTag: "03 · ROOM",
    offsetX: -10,
    offsetY: 3,
    Icon: Buildings,
  },
  {
    id: "calendar",
    title: "Campus Calendar",
    scatteredTag: "Manual notes",
    coordinatedNote: "Midday & prayer windows held",
    coordinateTag: "04 · TIME",
    offsetX: 12,
    offsetY: -2,
    Icon: CalendarCheck,
  },
];

/**
 * Act I right-column Convergence Canvas demonstrating 4 fragmented campus
 * scheduling inputs aligning cleanly along a single X-Azure meridian.
 * Uses CSS @property `.state-tone-surface` rim morphing and `.observatory-sheen`.
 */
export function ConvergenceCanvas({ className }: { className?: string }) {
  const [mode, setMode] = useState<ConvergenceMode>("coordinated");
  const prefersReducedMotion = useReducedMotion() ?? false;
  const isCoordinated = mode === "coordinated";

  const handlePointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (prefersReducedMotion || event.pointerType !== "mouse") return;
    const rect = event.currentTarget.getBoundingClientRect();
    event.currentTarget.style.setProperty("--mx", `${event.clientX - rect.left}px`);
    event.currentTarget.style.setProperty("--my", `${event.clientY - rect.top}px`);
  };

  return (
    <div
      data-testid="convergence-canvas"
      data-tone={isCoordinated ? "healthy" : "warning"}
      onPointerMove={handlePointerMove}
      className={cn(
        "ledger-sheet observatory-sheen state-tone-surface relative overflow-hidden p-4 sm:p-5",
        "border-[var(--tone-rim)] shadow-[inset_0_1px_0_var(--tone-rim),var(--highlight-top),var(--shadow-sheet)]",
        className,
      )}
    >
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 h-[56px]"
        style={{
          background:
            "radial-gradient(85% 100% at 50% 0%, var(--tone-glow), transparent 72%)",
        }}
      />

      <div className="relative z-10 flex flex-wrap items-center justify-between gap-2.5 border-b border-[var(--border-subtle)] pb-3.5">
        <div>
          <p className="text-[12.5px] font-semibold text-[var(--ink-primary)]">
            Departmental Schedule Alignment
          </p>
          <p className="text-[11.5px] text-[var(--ink-secondary)]">
            {isCoordinated
              ? "Four campus inputs unified into one clash-free week"
              : "Four separate inputs before schedule coordination"}
          </p>
        </div>

        <AnimatedTabs
          ariaLabel="Convergence view mode"
          idPrefix="convergence-mode"
          variant="segment"
          value={mode}
          onValueChange={setMode}
          tabs={[
            { value: "scattered", label: "Scattered Inputs" },
            { value: "coordinated", label: "Coordinated" },
          ]}
        />
      </div>

      <div className="relative z-10 mt-4 space-y-2.5">
        {/* Central X-Azure meridian conduit */}
        <div
          aria-hidden="true"
          className={cn(
            "pointer-events-none absolute top-2 bottom-2 left-5 w-[2px] rounded-full transition-opacity duration-200",
            isCoordinated
              ? "bg-[var(--accent-brand)] opacity-70"
              : "border-l border-dashed border-[var(--border-strong)] bg-transparent opacity-50",
          )}
        />

        {DOMAINS.map(
          ({
            id,
            title,
            scatteredTag,
            coordinatedNote,
            coordinateTag,
            offsetX,
            offsetY,
            Icon,
          }) => (
            <motion.div
              key={id}
              layout={!prefersReducedMotion}
              animate={
                prefersReducedMotion
                  ? undefined
                  : isCoordinated
                    ? { x: 0, y: 0, opacity: 1, scale: 1 }
                    : { x: offsetX, y: offsetY, opacity: 0.92, scale: 0.99 }
              }
              transition={prefersReducedMotion ? { duration: 0 } : SPRING_LAYOUT}
              className={cn(
                "relative flex items-center justify-between gap-3 rounded-[var(--r-card)] border px-3.5 py-2.5 transition-colors",
                isCoordinated
                  ? "border-[var(--border-subtle)] bg-[var(--bg-surface)] shadow-[var(--highlight-top)]"
                  : "border-dashed border-[var(--border-strong)] bg-[var(--bg-canvas)]",
              )}
            >
              <div className="flex min-w-0 items-center gap-3">
                <span
                  className={cn(
                    "relative z-10 flex h-8 w-8 shrink-0 items-center justify-center rounded-[var(--r-control)] border transition-colors",
                    isCoordinated
                      ? "border-[var(--accent-brand-border)] bg-[var(--accent-brand-soft)] text-[var(--accent-brand)]"
                      : "border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--ink-secondary)]",
                  )}
                >
                  <Icon size={16} aria-hidden="true" />
                </span>
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="truncate text-[13px] font-semibold text-[var(--ink-primary)]">
                      {title}
                    </span>
                    {isCoordinated && (
                      <span className="font-mono-tabular hidden text-[10px] tracking-[0.04em] text-[var(--accent-brand)] sm:inline">
                        {coordinateTag}
                      </span>
                    )}
                  </div>
                  <div className="truncate text-[11.5px] text-[var(--ink-secondary)]">
                    {isCoordinated ? coordinatedNote : scatteredTag}
                  </div>
                </div>
              </div>

              <span
                className={cn(
                  "font-mono-tabular inline-flex shrink-0 items-center gap-1 rounded-[var(--r-pill)] border px-2 py-0.5 text-[11px] font-medium whitespace-nowrap",
                  isCoordinated
                    ? "border-[var(--sem-lab-border)] bg-[var(--sem-lab-bg)] text-[var(--sem-lab-ink)]"
                    : "border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--ink-muted)]",
                )}
              >
                {isCoordinated && <CheckCircle size={12} weight="fill" aria-hidden="true" />}
                <span>{isCoordinated ? "Aligned" : "Unlinked"}</span>
              </span>
            </motion.div>
          ),
        )}
      </div>
    </div>
  );
}
