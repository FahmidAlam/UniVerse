import { CheckCircle, CircleNotch } from "@phosphor-icons/react";
import { motion, useReducedMotion } from "motion/react";
import type { ReactNode } from "react";
import { ActionCopyButton } from "@/components/ui/ActionSwapCascade";
import { Badge } from "@/components/ui/Badge";
import { IntersectingRings } from "@/components/ui/IntersectingRings";
import type { EngineJobState } from "@/features/routine/types";
import { SPRING_LAYOUT } from "@/shared/motion/tokens";
import { cn } from "@/lib/utils";

export interface SolverConduitStage {
  state: EngineJobState;
  step: string;
  label: string;
  caption: string;
}

export const SOLVER_CONDUIT_STAGES: readonly SolverConduitStage[] = [
  {
    state: "queued",
    step: "1",
    label: "Queued",
    caption: "Awaiting solver worker",
  },
  {
    state: "ingesting",
    step: "2",
    label: "Ingesting",
    caption: "Parsing workbook & room pools",
  },
  {
    state: "solving",
    step: "3",
    label: "CP-SAT Solving",
    caption: "Optimizing clash-free slots",
  },
  {
    state: "rendering",
    step: "4",
    label: "Rendering",
    caption: "Building 7-day Excel & data sheets",
  },
];

export interface SolverExecutionConduitProps {
  title?: string;
  jobId?: string | null;
  activeStageIdx: number;
  isBusy: boolean;
  isDone: boolean;
  isError: boolean;
  elapsedText: string;
  isRateLimitedBackoff?: boolean;
  reconnectingInfo?: {
    attempt: number;
    maxAttempts: number;
    reason?: string;
  } | null;
  headerActions?: ReactNode;
  children?: ReactNode;
  "data-testid"?: string;
  "aria-label"?: string;
}

export function SolverExecutionConduit({
  title = "Solver Execution Status",
  jobId,
  activeStageIdx,
  isBusy,
  isDone,
  isError,
  elapsedText,
  isRateLimitedBackoff = false,
  reconnectingInfo = null,
  headerActions,
  children,
  "data-testid": dataTestId = "solver-timeline-panel",
  "aria-label": ariaLabel = "CP-SAT solver execution timeline",
}: SolverExecutionConduitProps) {
  const prefersReducedMotion = useReducedMotion() ?? false;

  const progressRatio = isDone
    ? 1
    : activeStageIdx <= 0
      ? 0
      : Math.min(1, activeStageIdx / (SOLVER_CONDUIT_STAGES.length - 1));

  return (
    <section
      aria-label={ariaLabel}
      data-testid={dataTestId}
      data-tone={
        isError
          ? "conflict"
          : isDone
            ? "healthy"
            : reconnectingInfo
              ? "warning"
              : isBusy
                ? "healthy"
                : undefined
      }
      className="ledger-card state-tone-surface observatory-sheen space-y-4 p-5"
    >
      {/* Header Row */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5">
          {isBusy && <IntersectingRings size={30} active={isBusy} />}
          <h3 className="text-[15px] font-semibold text-[var(--ink-primary)]">
            {title}
          </h3>
          {jobId && (
            <span className="inline-flex items-center gap-1 rounded-full border border-[var(--border-default)] bg-[var(--bg-elevated)] py-0.5 pl-2.5 pr-1">
              <span className="font-mono-tabular text-[11.5px] font-medium text-[var(--ink-secondary)]">
                Job {jobId}
              </span>
              <ActionCopyButton
                value={jobId}
                idleLabel="Copy"
                copiedLabel="Copied"
                ariaLabel={`Copy job ID ${jobId}`}
                className="h-5 px-1.5 text-[10.5px]"
              />
            </span>
          )}
          {isRateLimitedBackoff && (
            <Badge tone="joint" mono>
              429 backoff (+4s)
            </Badge>
          )}
          {reconnectingInfo && (
            <Badge tone="joint" mono data-testid="solver-reconnecting-badge">
              Reconnecting ({reconnectingInfo.attempt}/{reconnectingInfo.maxAttempts})
            </Badge>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {headerActions}
          <span
            data-testid="solver-elapsed-pill"
            className="font-mono-tabular tabular-nums-strict inline-flex items-center rounded-full border border-[var(--border-default)] bg-[var(--bg-elevated)] px-3 py-1 text-[12.5px] font-semibold text-[var(--ink-primary)]"
          >
            Elapsed {elapsedText}
          </span>
        </div>
      </div>

      {reconnectingInfo && (
        <div
          role="status"
          data-testid="solver-reconnecting-banner"
          className="flex items-center gap-2.5 rounded-[var(--r-control)] border border-[var(--sem-joint-border)] bg-[var(--sem-joint-bg)] px-3.5 py-2.5 text-[12.5px] text-[var(--sem-joint-ink)]"
        >
          <CircleNotch
            size={15}
            className={cn("shrink-0", !prefersReducedMotion && "animate-spin")}
            aria-hidden="true"
          />
          <span>
            Reconnecting to solver engine (attempt {reconnectingInfo.attempt}/
            {reconnectingInfo.maxAttempts})… Your job stays saved in Postgres while the connection recovers.
          </span>
        </div>
      )}

      {/* Connected 4-Stage Pipeline */}
      <div className="relative pt-1">
        {/* Continuous Horizontal Track Rail (visible >= sm) */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute left-[12.5%] right-[12.5%] top-[24px] hidden h-[3px] overflow-hidden rounded-full bg-[var(--border-subtle)] sm:block"
        >
          <motion.div
            className="h-full origin-left rounded-full bg-[var(--accent-brand)]"
            initial={false}
            animate={{ scaleX: progressRatio }}
            transition={prefersReducedMotion ? { duration: 0 } : SPRING_LAYOUT}
          />
        </div>

        <ol className="relative grid grid-cols-1 gap-2.5 sm:grid-cols-4">
          {SOLVER_CONDUIT_STAGES.map((stage, idx) => {
            const isCompleted = isDone || (isBusy && activeStageIdx > idx);
            const isCurrent = isBusy && !isDone && activeStageIdx === idx;
            const nodeState = isCompleted
              ? "completed"
              : isCurrent
                ? "active"
                : "pending";

            return (
              <li
                key={stage.state}
                data-state={nodeState}
                className={cn(
                  "flex items-start gap-2.5 rounded-[var(--r-control)] border px-3 py-2.5 transition-colors sm:flex-col sm:items-center sm:text-center",
                  isCompleted
                    ? "border-[var(--sem-lab-border)] bg-[var(--sem-lab-bg)] text-[var(--sem-lab-ink)]"
                    : isCurrent
                      ? "border-[var(--accent-brand)] bg-[var(--accent-brand-soft)] text-[var(--accent-brand)] shadow-xs"
                      : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--ink-muted)]",
                )}
              >
                <span
                  className={cn(
                    "relative z-[1] flex h-7 w-7 shrink-0 items-center justify-center rounded-full border text-[11px] font-semibold",
                    isCompleted
                      ? "border-[var(--sem-lab-border)] bg-[var(--bg-surface)] text-[var(--sem-lab-ink)]"
                      : isCurrent
                        ? "border-[var(--accent-brand)] bg-[var(--bg-surface)] text-[var(--accent-brand)]"
                        : "border-[var(--border-default)] bg-[var(--bg-elevated)] text-[var(--ink-muted)]",
                  )}
                >
                  {isCurrent && !prefersReducedMotion && (
                    <motion.span
                      aria-hidden="true"
                      className="pointer-events-none absolute -inset-1 rounded-full border-2 border-[var(--accent-brand)]"
                      animate={{ opacity: [0.65, 0.15, 0.65], scale: [1, 1.14, 1] }}
                      transition={{ duration: 1.8, repeat: Infinity, ease: "easeInOut" }}
                    />
                  )}
                  {isCompleted ? (
                    <CheckCircle size={17} weight="fill" aria-hidden="true" />
                  ) : isCurrent ? (
                    <CircleNotch
                      size={16}
                      className={cn(!prefersReducedMotion && "animate-spin")}
                      aria-hidden="true"
                    />
                  ) : (
                    <span className="font-mono-tabular">{stage.step}</span>
                  )}
                </span>

                <div className="min-w-0 space-y-0.5">
                  <div
                    className={cn(
                      "text-[12.5px] leading-tight",
                      isCurrent || isCompleted ? "font-semibold" : "font-medium",
                    )}
                  >
                    {stage.label}
                  </div>
                  <div className="text-[11px] leading-snug opacity-80">
                    {stage.caption}
                  </div>
                </div>
              </li>
            );
          })}
        </ol>
      </div>

      {children}
    </section>
  );
}
