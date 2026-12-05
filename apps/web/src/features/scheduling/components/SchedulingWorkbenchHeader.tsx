import {
  ArrowUpRight,
  Eye,
  GitBranch,
  GridFour,
  LockSimple,
  Table,
  WarningCircle,
} from "@phosphor-icons/react";
import { motion, useReducedMotion } from "motion/react";
import { Link, useInRouterContext } from "react-router-dom";
import { AdminPageHeader } from "@/features/admin/components/AdminPageHeader";
import type {
  ArtifactFreshnessSummary,
  RevisionContext,
  SchedulingGateState,
  WorkbenchMode,
  WorkbenchStageId,
} from "@/features/scheduling/types";
import { cn } from "@/lib/utils";
import { TOUCH_TAP_CLASS } from "@/shared/lib/touch";
import { SPRING_LAYOUT, SPRING_PRESS } from "@/shared/motion/tokens";

export const WORKBENCH_STAGES: readonly {
  id: WorkbenchStageId;
  step: string;
  label: string;
  shortLabel: string;
  hint: string;
  requiredGate?: "gateA" | "gateC" | "gateD";
}[] = [
  {
    id: "distribution",
    step: "1",
    label: "Distribution Ledger",
    shortLabel: "Distribution",
    hint: "Review accepted course offerings and record audited adjustments before solving.",
    requiredGate: "gateA",
  },
  {
    id: "policy",
    step: "2",
    label: "Policy Studio",
    shortLabel: "Policy",
    hint: "Configure committee scheduling rules (weekends, gaps, off-day resolution, and lab boundaries).",
    requiredGate: "gateC",
  },
  {
    id: "readiness",
    step: "3",
    label: "Preflight & Readiness",
    shortLabel: "Readiness",
    hint: "Run automated checks on faculty off-days, lab windows, and course completeness before solving.",
    requiredGate: "gateC",
  },
  {
    id: "generate",
    step: "4",
    label: "Revision Solve",
    shortLabel: "Solve",
    hint: "Generate a conflict-free timetable from the active revision or an uploaded .xlsx workbook.",
    requiredGate: "gateD",
  },
  {
    id: "review",
    step: "5",
    label: "Review, Diff & Publish",
    shortLabel: "Review",
    hint: "Compare the new timetable against the active routine, inspect changes, and archive-publish.",
    requiredGate: "gateD",
  },
];

interface SchedulingWorkbenchHeaderProps {
  mode: WorkbenchMode;
  onModeChange?: (mode: WorkbenchMode) => void;
  activeStage: WorkbenchStageId;
  onSelectStage: (stage: WorkbenchStageId) => void;
  gates: SchedulingGateState;
  revision: RevisionContext | null;
  freshness: ArtifactFreshnessSummary;
  criticalReadinessCount: number;
}

export function SchedulingWorkbenchHeader({
  mode,
  activeStage,
  onSelectStage,
  gates,
  revision,
  criticalReadinessCount,
}: SchedulingWorkbenchHeaderProps) {
  const isPreview = mode === "preview";
  const inRouter = useInRouterContext();
  const prefersReducedMotion = useReducedMotion() ?? false;
  const hasUnavailableServices =
    !isPreview &&
    (!gates.gateA.unlocked ||
      !gates.gateB.unlocked ||
      !gates.gateC.unlocked ||
      !gates.gateD.unlocked);

  const revisionMeta = revision ? (
    <div
      data-testid="workbench-revision-provenance"
      className="font-mono-tabular flex flex-wrap items-center gap-2 rounded-[var(--r-control)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5 text-[11.5px] text-[var(--ink-secondary)]"
    >
      <span className="inline-flex items-center gap-1 font-semibold text-[var(--ink-primary)]">
        <GitBranch size={13} aria-hidden="true" />
        Rev #{revision.revisionNumber} (v{revision.revisionVersion})
      </span>
      <span aria-hidden="true">·</span>
      <span>{revision.semester}</span>
      <span aria-hidden="true">·</span>
      <span>{revision.totalRows} offerings</span>
    </div>
  ) : (
    <div className="font-mono-tabular flex items-center gap-1.5 rounded-[var(--r-control)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5 text-[11.5px] text-[var(--ink-muted)]">
      <Table size={13} aria-hidden="true" />
      <span>No active course distribution selected</span>
    </div>
  );

  return (
    <div className="space-y-4">
      <AdminPageHeader
        title="Committee Scheduling Workbench"
        subtitle="Committee governance console: manage audited course revisions, configure R1–R16 scheduling policies, run preflight checks, and compare candidate diffs before publishing."
        tone={hasUnavailableServices ? "warning" : "healthy"}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {revisionMeta}
            {inRouter ? (
              <Link
                to="/admin/timetable/grid"
                className="btn-secondary !h-[32px] !px-2.5 !text-[12px] no-underline"
              >
                <GridFour size={13} aria-hidden="true" />
                <span>Routine Matrix</span>
                <ArrowUpRight size={12} aria-hidden="true" />
              </Link>
            ) : (
              <a
                href="/admin/timetable/grid"
                className="btn-secondary !h-[32px] !px-2.5 !text-[12px] no-underline"
              >
                <GridFour size={13} aria-hidden="true" />
                <span>Routine Matrix</span>
                <ArrowUpRight size={12} aria-hidden="true" />
              </a>
            )}
          </div>
        }
      >
        {/* 5-Stage URL-Synced Stepper */}
        <div className="space-y-2.5">
          <nav
            aria-label="Scheduling workbench stages"
            className="grid grid-cols-2 gap-2 sm:grid-cols-5"
          >
            {WORKBENCH_STAGES.map((stage) => {
              const active = activeStage === stage.id;
              const gateLocked =
                !isPreview &&
                Boolean(stage.requiredGate && !gates[stage.requiredGate].unlocked);
              const showCriticalBadge =
                stage.id === "readiness" &&
                criticalReadinessCount > 0 &&
                (isPreview || gates.gateC.unlocked);

              return (
                <motion.button
                  key={stage.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  data-testid={`workbench-stage-${stage.id}`}
                  onClick={() => onSelectStage(stage.id)}
                  whileTap={prefersReducedMotion ? undefined : { scale: 0.98 }}
                  transition={prefersReducedMotion ? { duration: 0 } : SPRING_PRESS}
                  className={cn(
                    TOUCH_TAP_CLASS,
                    "relative flex min-h-[40px] cursor-pointer items-center justify-between gap-2 rounded-[var(--r-control)] border px-3 py-2 text-left text-[12.5px] transition-colors",
                    active
                      ? "border-[var(--border-strong)] bg-[var(--bg-raised)] font-semibold text-[var(--ink-primary)]"
                      : "border-[var(--border-subtle)] bg-[var(--bg-surface)] font-medium text-[var(--ink-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--ink-primary)]",
                  )}
                >
                  {active && (
                    <motion.span
                      layoutId="workbench-stage-indicator"
                      transition={prefersReducedMotion ? { duration: 0 } : SPRING_LAYOUT}
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-x-2 -bottom-[1px] h-[2px] rounded-full bg-[var(--accent-brand)]"
                    />
                  )}
                  <span className="flex min-w-0 items-center gap-2">
                    <span
                      className={cn(
                        "font-mono-tabular inline-flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-full border text-[10px]",
                        active
                          ? "border-[var(--accent-brand)] bg-[var(--accent-brand-soft)] text-[var(--accent-brand)]"
                          : "border-[var(--border-control)] text-[var(--ink-muted)]",
                      )}
                    >
                      {stage.step}
                    </span>
                    <span className="truncate lg:hidden">{stage.shortLabel}</span>
                    <span className="hidden truncate lg:inline">
                      {stage.label}
                    </span>
                  </span>
                  {gateLocked && (
                    <LockSimple
                      size={12}
                      className="shrink-0 text-[var(--sem-joint-bar)]"
                      aria-hidden="true"
                    />
                  )}
                  {showCriticalBadge && (
                    <span className="font-mono-tabular shrink-0 rounded bg-[var(--sem-conflict-bg)] px-1.5 py-[1px] text-[10px] font-semibold text-[var(--sem-conflict-ink)]">
                      {criticalReadinessCount}
                    </span>
                  )}
                </motion.button>
              );
            })}
          </nav>

          {/* Plain-English Active Stage Guide */}
          {(() => {
            const current = WORKBENCH_STAGES.find((s) => s.id === activeStage);
            if (!current) return null;
            return (
              <p
                data-testid="workbench-stage-hint"
                className="text-[12.5px] leading-[1.45] text-[var(--ink-secondary)]"
              >
                <span className="font-semibold text-[var(--ink-primary)]">
                  Step {current.step} · {current.label}:
                </span>{" "}
                {current.hint}
              </p>
            );
          })()}
        </div>
      </AdminPageHeader>

      {/* Calm plain-English notice ONLY when a backend service is genuinely unreachable */}
      {hasUnavailableServices && (
        <div
          role="status"
          data-testid="workbench-service-unavailable-notice"
          data-tone="warning"
          className="state-tone-surface flex flex-wrap items-center gap-2.5 rounded-[var(--r-card)] border border-[var(--border-subtle)] border-l-[3px] border-l-[var(--sem-joint-bar)] bg-[var(--bg-elevated)] px-4 py-2.5 text-[12.5px] text-[var(--ink-secondary)]"
        >
          <WarningCircle
            size={16}
            className="shrink-0 text-[var(--sem-joint-bar)]"
            aria-hidden="true"
          />
          <span>
            Some scheduling services are currently unavailable on this
            environment. Stages requiring those services remain locked until
            enabled.
          </span>
        </div>
      )}

      {/* Local sample preview banner (shown only when preview harness is active) */}
      {isPreview && (
        <div
          role="status"
          data-testid="design-preview-watermark"
          className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--r-card)] border border-[var(--border-subtle)] border-l-[3px] border-l-[var(--sem-joint-bar)] bg-[var(--bg-elevated)] px-4 py-2.5 text-[12.5px] text-[var(--ink-secondary)]"
        >
          <div className="flex items-center gap-2 font-mono-tabular font-semibold text-[var(--ink-primary)]">
            <Eye size={16} className="shrink-0 text-[var(--sem-joint-bar)]" aria-hidden="true" />
            <span>
              LOCAL SAMPLE WORKSPACE · 23 CSE sample offerings · Changes stay local
            </span>
          </div>
        </div>
      )}
    </div>
  );
}
