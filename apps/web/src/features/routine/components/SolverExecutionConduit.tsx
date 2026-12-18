import { CheckCircle, CircleNotch, XCircle } from "@phosphor-icons/react";
import { motion, useReducedMotion } from "motion/react";
import type { ReactNode } from "react";
import { ActionCopyButton } from "@/components/ui/ActionSwapCascade";
import { Badge } from "@/components/ui/Badge";
import { IntersectingRings } from "@/components/ui/IntersectingRings";
import type {
  EngineJobState,
  SolverOutcomeDiagnostics,
  SolverProgressDetail,
} from "@/features/routine/types";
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
  outcome?: SolverOutcomeDiagnostics["outcome"] | null;
  elapsedText: string;
  progress?: number;
  progressDetail?: SolverProgressDetail | null;
  resumeCount?: number;
  survivesRestart?: boolean;
  timeLimitS?: number;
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
  outcome = null,
  elapsedText,
  progress = 0,
  progressDetail = null,
  resumeCount = 0,
  survivesRestart = false,
  timeLimitS,
  isRateLimitedBackoff = false,
  reconnectingInfo = null,
  headerActions,
  children,
  "data-testid": dataTestId = "solver-timeline-panel",
  "aria-label": ariaLabel = "CP-SAT solver execution timeline",
}: SolverExecutionConduitProps) {
  const prefersReducedMotion = useReducedMotion() ?? false;

  const failedStageIdx = isError
    ? outcome === "INPUT_ERROR"
      ? 1
      : outcome === "INFEASIBLE" || outcome === "TIME_LIMIT_EXHAUSTED"
        ? 2
        : outcome === "RULE_CHECK_FAILED"
          ? 3
          : Math.max(0, Math.min(SOLVER_CONDUIT_STAGES.length - 1, activeStageIdx))
    : -1;

  const errorStatusBadgeLabel =
    outcome === "INPUT_ERROR"
      ? "Pre-Solve Validation Failed"
      : outcome === "INFEASIBLE"
        ? "Infeasible Constraints"
        : outcome === "TIME_LIMIT_EXHAUSTED"
          ? "Solver Timed Out"
          : outcome === "RULE_CHECK_FAILED"
            ? "Final Check Failed"
            : "Run Failed";

  const effectiveStageIdx = isError ? failedStageIdx : activeStageIdx;

  const progressRatio = isDone
    ? 1
    : effectiveStageIdx <= 0
      ? 0
      : Math.min(1, effectiveStageIdx / (SOLVER_CONDUIT_STAGES.length - 1));

  const formattedBudget =
    typeof timeLimitS === "number" && timeLimitS > 0
      ? timeLimitS >= 60
        ? `${Math.floor(timeLimitS / 60)}m${timeLimitS % 60 > 0 ? ` ${timeLimitS % 60}s` : ""}`
        : `${timeLimitS}s`
      : null;

  const savedSteps = [
    typeof progressDetail?.days_total === "number"
      ? `Day ${progressDetail.days_done ?? 0} of ${progressDetail.days_total} finished`
      : "",
    resumeCount > 0 ? `resumed ${resumeCount === 1 ? "once" : `${resumeCount} times`}` : "",
  ]
    .filter(Boolean)
    .join(" · ");

  const pctDisplay = Math.max(0, Math.min(100, Math.round(progress * 100)));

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
          {isError && (
            <Badge tone="conflict" data-testid="solver-error-status-badge">
              {errorStatusBadgeLabel}
            </Badge>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {headerActions}
          <span
            data-testid="solver-elapsed-pill"
            className={cn(
              "font-mono-tabular tabular-nums-strict inline-flex items-center rounded-full border px-3 py-1 text-[12.5px] font-semibold",
              isError
                ? "border-[var(--sem-conflict-border)] bg-[var(--sem-conflict-bg)] text-[var(--sem-conflict-ink)]"
                : "border-[var(--border-default)] bg-[var(--bg-elevated)] text-[var(--ink-primary)]",
            )}
          >
            {isError
              ? `Stopped · ${elapsedText}`
              : isDone
                ? `Completed · ${elapsedText}`
                : formattedBudget
                  ? `Elapsed ${elapsedText} / ${formattedBudget}`
                  : `Elapsed ${elapsedText}`}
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
            {reconnectingInfo.maxAttempts})… The engine keeps working while the connection recovers.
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
            const isCompleted =
              isDone ||
              (isBusy && activeStageIdx > idx) ||
              (isError && failedStageIdx > idx);
            const isCurrent = isBusy && !isDone && activeStageIdx === idx;
            const isFailed = isError && failedStageIdx === idx;
            const nodeState = isFailed
              ? "failed"
              : isCompleted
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
                  isFailed
                    ? "border-[var(--sem-conflict-border)] bg-[var(--sem-conflict-bg)] text-[var(--sem-conflict-ink)]"
                    : isCompleted
                      ? "border-[var(--sem-lab-border)] bg-[var(--sem-lab-bg)] text-[var(--sem-lab-ink)]"
                      : isCurrent
                        ? "border-[var(--accent-brand)] bg-[var(--accent-brand-soft)] text-[var(--accent-brand)] shadow-xs"
                        : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--ink-muted)]",
                )}
              >
                <span
                  className={cn(
                    "relative z-[1] flex h-7 w-7 shrink-0 items-center justify-center rounded-full border text-[11px] font-semibold",
                    isFailed
                      ? "border-[var(--sem-conflict-border)] bg-[var(--bg-surface)] text-[var(--sem-conflict-ink)]"
                      : isCompleted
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
                  {isFailed ? (
                    <XCircle size={17} weight="fill" aria-hidden="true" />
                  ) : isCompleted ? (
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
                      isFailed || isCurrent || isCompleted ? "font-semibold" : "font-medium",
                    )}
                  >
                    {stage.label}
                  </div>
                  <div className="text-[11px] leading-snug opacity-80">
                    {isFailed && outcome === "INPUT_ERROR"
                      ? "Blocked by pre-solve validation"
                      : isFailed && outcome === "RULE_CHECK_FAILED"
                        ? "Stopped: a rule is broken, so no file was made"
                        : stage.caption}
                  </div>
                </div>
              </li>
            );
          })}
        </ol>
      </div>

      {/* Live CP-SAT Sub-Phase & Daytime Room Exhaustion Telemetry */}
      {isBusy && !isDone && activeStageIdx === 2 && (
        <div
          role="status"
          aria-live="polite"
          data-testid="solver-live-telemetry"
          className="space-y-2.5 rounded-[var(--r-control)] border border-[var(--border-default)] bg-[var(--bg-elevated)] px-3.5 py-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2">
              <CircleNotch
                size={14}
                className={cn(
                  "shrink-0 text-[var(--accent-brand)]",
                  !prefersReducedMotion && "animate-spin",
                )}
                aria-hidden="true"
              />
              <span className="truncate text-[12.5px] font-medium text-[var(--ink-primary)]">
                {progressDetail?.label ??
                  "Presolving hard constraints, tri-semester room pools & daily bounds…"}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {savedSteps && (
                <span
                  data-testid="solver-saved-steps"
                  className="font-mono-tabular text-[11.5px] text-[var(--ink-secondary)]"
                >
                  {savedSteps}
                </span>
              )}
              {typeof progressDetail?.daytime_utilization_pct === "number" && (
                <Badge
                  tone={
                    progressDetail.daytime_utilization_pct >= 99.9
                      ? "lab"
                      : "theory"
                  }
                  mono
                  data-testid="solver-live-utilization-badge"
                >
                  Daytime rooms {progressDetail.daytime_utilization_pct.toFixed(1)}%
                </Badge>
              )}
              {typeof progressDetail?.online_floor === "number" && (
                <Badge tone="neutral" mono data-testid="solver-live-online-badge">
                  {typeof progressDetail.online_current === "number"
                    ? `Online P8: ${progressDetail.online_current} (floor ${progressDetail.online_floor})`
                    : `Online P8 floor: ${progressDetail.online_floor}`}
                </Badge>
              )}
              <span className="font-mono-tabular text-[11.5px] font-semibold text-[var(--ink-secondary)]">
                {pctDisplay}%
              </span>
            </div>
          </div>

          <div
            aria-hidden="true"
            className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--border-subtle)]"
          >
            <motion.div
              className="h-full origin-left rounded-full bg-[var(--accent-brand)]"
              initial={false}
              animate={{ scaleX: Math.max(0.06, Math.min(1, progress || 0.2)) }}
              transition={prefersReducedMotion ? { duration: 0 } : SPRING_LAYOUT}
            />
          </div>

          <p className="text-[11px] leading-snug text-[var(--ink-muted)]">
            {typeof progressDetail?.days_total === "number"
              ? survivesRestart
                ? "Each finished day is saved. If the connection or the engine stops, it continues from there."
                : "The engine keeps working if your connection drops. Keep this tab open."
              : progressDetail?.online_current == null
              ? "Presolving constraints & searching for initial clash-free placement (may take 1–3 min on single-core cloud workers). Job progress stays durable in Postgres."
              : "Phase 1 prioritizes 100% daytime CSE classroom & lab exhaustion before Phase 2 polishes 2–5 daily bounds and left/right packing. Exits early as soon as optimal is proven."}
          </p>
        </div>
      )}

      {children}
    </section>
  );
}
