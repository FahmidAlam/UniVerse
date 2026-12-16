import {
  ArrowRight,
  CaretDown,
  CaretRight,
  CheckCircle,
  Clock,
  Question,
  ShieldWarning,
  SlidersHorizontal,
  WarningCircle,
} from "@phosphor-icons/react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { RuleBadge } from "@/components/ui/RuleBadge";
import { getRuleForConflict } from "@/core/rules/ruleRegistry";
import { upsertEligibilityRecord } from "@/features/admin/services/eligibilityService";
import { useAuth } from "@/features/auth/AuthProvider";
import type {
  ResolvedFacultyOffDay,
  SolverConflictItem,
  SolverOutcomeDiagnostics,
  SolverOutcomeStatus,
} from "@/features/routine/types";
import { cn } from "@/lib/utils";

const ROUTE_CTA_LABELS: Record<string, string> = {
  "/admin/timetable/faculty": "Fix in Faculty",
  "/admin/timetable/rooms": "Fix in Rooms",
  "/admin/timetable/batches": "Fix in Batches",
  "/admin/timetable/courses": "Fix in Courses",
  "/admin/timetable/course-eligibility": "Open Eligibility",
  "/admin/scheduling": "Open Policy Studio",
  "/admin/timetable/settings": "Fix in Settings",
};

function resolveConflictRoute(conflict: SolverConflictItem): {
  to: string;
  label: string;
} {
  if (conflict.rule === "COURSE_ELIGIBILITY") {
    const search = new URLSearchParams();
    if (conflict.teacher) search.set("faculty", conflict.teacher);
    if (conflict.course_code) search.set("course", conflict.course_code);
    const query = search.toString();
    return {
      to: `/admin/timetable/course-eligibility${query ? `?${query}` : ""}`,
      label: "Open Eligibility",
    };
  }
  if (conflict.suggested_route && ROUTE_CTA_LABELS[conflict.suggested_route]) {
    return {
      to: conflict.suggested_route,
      label: ROUTE_CTA_LABELS[conflict.suggested_route]!,
    };
  }
  switch (conflict.entity_type) {
    case "faculty":
      return { to: "/admin/timetable/faculty", label: "Fix in Faculty" };
    case "room":
      return { to: "/admin/timetable/rooms", label: "Fix in Rooms" };
    case "section":
      return { to: "/admin/timetable/batches", label: "Fix in Batches" };
    case "course":
      return { to: "/admin/timetable/courses", label: "Fix in Courses" };
    case "settings":
      return { to: "/admin/timetable/settings", label: "Fix in Settings" };
    default:
      return { to: "/admin/scheduling", label: "Open Policy Studio" };
  }
}

interface ConflictGroup {
  key: string;
  conflict: SolverConflictItem;
  sections: string[];
}

function groupConflicts(conflicts: readonly SolverConflictItem[]): ConflictGroup[] {
  const grouped = new Map<string, ConflictGroup>();
  conflicts.forEach((conflict, index) => {
    if (
      conflict.rule !== "COURSE_ELIGIBILITY" ||
      !conflict.teacher ||
      !conflict.course_code
    ) {
      grouped.set(`item-${index}`, {
        key: `item-${index}`,
        conflict,
        sections: [],
      });
      return;
    }

    const key = JSON.stringify([
      conflict.teacher.toUpperCase(),
      conflict.course_code.toUpperCase(),
      conflict.conflict_kind ?? "",
    ]);
    const existing = grouped.get(key);
    if (existing) {
      if (conflict.section && !existing.sections.includes(conflict.section)) {
        existing.sections.push(conflict.section);
      }
    } else {
      grouped.set(key, {
        key,
        conflict,
        sections: conflict.section ? [conflict.section] : [],
      });
    }
  });
  return Array.from(grouped.values()).map((group) => ({
    ...group,
    sections: group.sections.sort((a, b) => a.localeCompare(b)),
  }));
}

interface OutcomeBannerMeta {
  title: string;
  description: string;
  toneClass: string;
  badgeTone: "lab" | "theory" | "joint" | "conflict" | "neutral";
  Icon: typeof CheckCircle;
}

function getOutcomeMeta(
  outcome: SolverOutcomeStatus,
  diagnostics: SolverOutcomeDiagnostics,
): OutcomeBannerMeta {
  switch (outcome) {
    case "OPTIMAL":
      return {
        title: "Optimal Schedule Found",
        description:
          "All mandatory departmental scheduling rules are satisfied with minimal soft preference penalty.",
        toneClass:
          "border-[var(--sem-lab-border)] bg-[var(--sem-lab-bg)] text-[var(--sem-lab-ink)]",
        badgeTone: "lab",
        Icon: CheckCircle,
      };
    case "FEASIBLE":
      return {
        title: "Feasible Schedule Found",
        description:
          diagnostics.termination_reason === "time_limit_with_incumbent"
            ? "Returned the best feasible schedule within the time limit; all departmental rules verified."
            : "All mandatory departmental scheduling rules are satisfied.",
        toneClass:
          "border-[var(--sem-theory-border)] bg-[var(--sem-theory-bg)] text-[var(--sem-theory-ink)]",
        badgeTone: "theory",
        Icon: CheckCircle,
      };
    case "INFEASIBLE":
      return {
        title: diagnostics.proven_infeasible
          ? "No Feasible Schedule (Proven Infeasible)"
          : "No Feasible Schedule Found",
        description:
          "Mandatory constraints cannot all be satisfied together. Resolve the flagged items below — hard rules are never silently relaxed.",
        toneClass:
          "border-[var(--sem-conflict-border)] bg-[var(--sem-conflict-bg)] text-[var(--sem-conflict-ink)]",
        badgeTone: "conflict",
        Icon: ShieldWarning,
      };
    case "TIME_LIMIT_EXHAUSTED":
      return {
        title: "Time Limit Exhausted (No Incumbent)",
        description:
          "The solver exhausted its time budget before finding a valid placement. This is not mathematical impossibility — raise the budget or ease tight windows.",
        toneClass:
          "border-[var(--sem-joint-border)] bg-[var(--sem-joint-bg)] text-[var(--sem-joint-ink)]",
        badgeTone: "joint",
        Icon: Clock,
      };
    case "UNKNOWN":
      return {
        title: "Solver Stopped (Unknown Outcome)",
        description:
          "OR-Tools terminated without proving feasibility or infeasibility. Inspect inputs or retry with a clean budget.",
        toneClass:
          "border-[var(--sem-joint-border)] bg-[var(--sem-joint-bg)] text-[var(--sem-joint-ink)]",
        badgeTone: "joint",
        Icon: Question,
      };
    case "INPUT_ERROR":
    default:
      return {
        title: "Pre-Solve Input Validation Failed",
        description:
          "Invalid or incomplete resource/policy declarations prevented solver execution. Correct the flagged items below and run again.",
        toneClass:
          "border-[var(--sem-conflict-border)] bg-[var(--sem-conflict-bg)] text-[var(--sem-conflict-ink)]",
        badgeTone: "conflict",
        Icon: WarningCircle,
      };
  }
}

export function SolverDiagnosticsPanel({
  diagnostics,
  className,
}: {
  diagnostics: SolverOutcomeDiagnostics;
  className?: string;
}) {
  const { isDevPreview } = useAuth();
  const queryClient = useQueryClient();
  const meta = getOutcomeMeta(diagnostics.outcome, diagnostics);
  const StatusIcon = meta.Icon;
  const conflicts = diagnostics.conflicts ?? [];
  const conflictGroups = useMemo(() => groupConflicts(conflicts), [conflicts]);
  const notAllowlistedGroups = conflictGroups.filter(
    ({ conflict }) =>
      conflict.rule === "COURSE_ELIGIBILITY" &&
      conflict.conflict_kind === "not_in_allowlist" &&
      Boolean(conflict.teacher && conflict.course_code),
  );
  const [resolvedEligibilityKeys, setResolvedEligibilityKeys] = useState<
    ReadonlySet<string>
  >(() => new Set());
  const [allowAllDialogOpen, setAllowAllDialogOpen] = useState(false);

  useEffect(() => {
    setResolvedEligibilityKeys(new Set());
  }, [diagnostics]);
  const soft = diagnostics.soft_metrics ?? null;
  const resolvedOffDays: ResolvedFacultyOffDay[] =
    diagnostics.resolved_faculty_off_days ??
    soft?.resolved_faculty_off_days ??
    [];
  const hasHybridResolved = resolvedOffDays.some(
    (r) =>
      r.provenance === "solver_resolved" || r.provenance === "partial_hybrid",
  );
  const [offDaysExpanded, setOffDaysExpanded] = useState(hasHybridResolved);

  const showSoftScorecard =
    soft !== null &&
    (diagnostics.outcome === "OPTIMAL" || diagnostics.outcome === "FEASIBLE");

  const invalidateEligibilityBaseline = async () => {
    await Promise.all([
      queryClient.invalidateQueries({
        queryKey: ["admin-timetable-eligibility"],
      }),
      queryClient.invalidateQueries({
        queryKey: ["admin-engine-baseline-config"],
      }),
      queryClient.invalidateQueries({
        queryKey: ["admin-dashboard-counts"],
      }),
    ]);
  };

  const eligibilityFixMutation = useMutation({
    mutationFn: async (group: ConflictGroup) => {
      const { conflict } = group;
      if (!conflict.teacher || !conflict.course_code) {
        throw new Error("This eligibility conflict is missing its teacher or course.");
      }
      await upsertEligibilityRecord(
        {
          acronym: conflict.teacher,
          course_code: conflict.course_code,
          is_eligible: true,
          priority: null,
          preferred_sections: [],
          section_constraint_mode: "none",
        },
        isDevPreview,
      );
    },
    onSuccess: async (_saved, group) => {
      setResolvedEligibilityKeys((previous) =>
        new Set(previous).add(group.key),
      );
      await invalidateEligibilityBaseline();
      toast.success(
        `Allowed ${group.conflict.teacher} for ${group.conflict.course_code}.`,
      );
    },
    onError: (error) => {
      toast.error(
        error instanceof Error ? error.message : "Could not update eligibility.",
      );
    },
  });

  const allowAllMutation = useMutation({
    mutationFn: async (groups: readonly ConflictGroup[]) => {
      const results = await Promise.all(
        groups.map(async (group) => {
          const { teacher, course_code: courseCode } = group.conflict;
          if (!teacher || !courseCode) {
            return { key: group.key, error: "Missing teacher or course." };
          }
          try {
            await upsertEligibilityRecord(
              {
                acronym: teacher,
                course_code: courseCode,
                is_eligible: true,
                priority: null,
                preferred_sections: [],
                section_constraint_mode: "none",
              },
              isDevPreview,
            );
            return { key: group.key, error: null };
          } catch (error) {
            return {
              key: group.key,
              error:
                error instanceof Error ? error.message : "Eligibility save failed.",
            };
          }
        }),
      );
      return results;
    },
    onSuccess: async (results) => {
      const succeeded = results.filter((result) => result.error === null);
      const failed = results.filter((result) => result.error !== null);
      setResolvedEligibilityKeys((previous) => {
        const next = new Set(previous);
        succeeded.forEach((result) => next.add(result.key));
        return next;
      });
      if (succeeded.length > 0) await invalidateEligibilityBaseline();
      setAllowAllDialogOpen(false);
      if (failed.length > 0) {
        toast.error(
          `${failed.length} eligibility rule(s) could not be saved: ${failed
            .map((result) => result.error)
            .join(" ")}`,
        );
      } else {
        toast.success(
          "All eligibility conflicts resolved — click Run CP-SAT Solver to continue.",
        );
      }
    },
  });

  return (
    <div
      data-testid="solver-diagnostics-panel"
      className={cn("space-y-3", className)}
    >
      {/* Semantic Outcome Banner */}
      <div
        role={
          diagnostics.outcome === "OPTIMAL" || diagnostics.outcome === "FEASIBLE"
            ? "status"
            : "alert"
        }
        data-testid={`solver-outcome-banner-${diagnostics.outcome}`}
        className={cn(
          "flex flex-wrap items-start justify-between gap-3 rounded-[var(--r-control)] border p-3.5 text-[12.5px]",
          meta.toneClass,
        )}
      >
        <div className="flex min-w-0 items-start gap-2.5">
          <StatusIcon
            size={18}
            weight={
              diagnostics.outcome === "OPTIMAL" ||
              diagnostics.outcome === "FEASIBLE"
                ? "fill"
                : "regular"
            }
            className="mt-0.5 shrink-0"
            aria-hidden="true"
          />
          <div className="min-w-0 space-y-0.5">
            <div className="font-semibold">{meta.title}</div>
            <p className="leading-[1.45]">{meta.description}</p>
            {diagnostics.error &&
              diagnostics.outcome !== "OPTIMAL" &&
              diagnostics.outcome !== "FEASIBLE" &&
              conflicts.length === 0 && (
                <p className="font-mono-tabular mt-1 text-[11.5px] opacity-90">
                  {diagnostics.error}
                </p>
              )}
          </div>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-1.5">
          <Badge tone={meta.badgeTone} mono>
            {diagnostics.outcome}
          </Badge>
          {diagnostics.termination_reason && (
            <Badge tone="neutral" mono>
              {diagnostics.termination_reason}
            </Badge>
          )}
        </div>
      </div>

      {/* Actionable Conflict Ledger */}
      {conflictGroups.length > 0 && (
        <div
          data-testid="solver-conflict-ledger"
          className="rounded-[var(--r-control)] border border-[var(--border-subtle)] bg-[var(--bg-surface)]"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] px-3.5 py-2.5">
            <span className="text-[12.5px] font-semibold text-[var(--ink-primary)]">
              Actionable Policy &amp; Conflict Ledger
            </span>
            <span className="font-mono-tabular text-[11.5px] text-[var(--ink-muted)]">
              {conflictGroups.length} item(s)
            </span>
            {notAllowlistedGroups.length > 1 && (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={allowAllMutation.isPending || eligibilityFixMutation.isPending}
                onClick={() => setAllowAllDialogOpen(true)}
              >
                Allow All Flagged ({notAllowlistedGroups.length})
              </Button>
            )}
          </div>

          <ul className="divide-y divide-[var(--border-subtle)]">
            {conflictGroups.map((group) => {
              const { conflict } = group;
              const rule = getRuleForConflict(conflict);
              const route = resolveConflictRoute(conflict);
              const isBlocker = conflict.severity === "blocker";
              const isEligibility =
                conflict.rule === "COURSE_ELIGIBILITY" &&
                Boolean(conflict.teacher && conflict.course_code);
              const isResolved = resolvedEligibilityKeys.has(group.key);
              const canInlineFix =
                isEligibility &&
                (conflict.conflict_kind === "not_in_allowlist" ||
                  conflict.conflict_kind === "blocked");
              return (
                <li
                  key={group.key}
                  data-testid={`conflict-item-${conflict.rule}`}
                  className="flex flex-wrap items-start justify-between gap-3 px-3.5 py-3 text-[12.5px]"
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <RuleBadge
                        rule={rule ?? conflict.rule}
                        tone={isBlocker ? "conflict" : "joint"}
                      />
                      {rule && (
                        <span className="text-[12px] font-medium text-[var(--ink-primary)]">
                          {rule.title}
                        </span>
                      )}
                      <Badge tone="neutral" mono>
                        {conflict.proven ? "Proven Conflict" : "Diagnostic Hint"}
                      </Badge>
                      {isResolved && (
                        <Badge tone="lab" className="inline-flex items-center gap-1">
                          <CheckCircle size={12} aria-hidden="true" />
                          Resolved
                        </Badge>
                      )}
                      {conflict.entity_id && (
                        <span className="font-mono-tabular text-[12px] font-semibold text-[var(--ink-primary)]">
                          {conflict.entity_id}
                        </span>
                      )}
                    </div>
                    <p className="leading-[1.45] text-[var(--ink-secondary)]">
                      {conflict.message}
                    </p>
                    {group.sections.length > 0 && (
                      <p
                        data-testid={`conflict-sections-${conflict.teacher}-${conflict.course_code}`}
                        className="font-mono-tabular text-[11.5px] text-[var(--ink-muted)]"
                      >
                        {group.sections.length} section
                        {group.sections.length === 1 ? "" : "s"}:{" "}
                        {group.sections.join(", ")}
                      </p>
                    )}
                  </div>

                  <div className="flex shrink-0 flex-wrap items-center gap-2">
                    {canInlineFix && !isResolved && (
                      <Button
                        type="button"
                        variant="primary"
                        size="sm"
                        disabled={
                          eligibilityFixMutation.isPending ||
                          allowAllMutation.isPending
                        }
                        onClick={() => eligibilityFixMutation.mutate(group)}
                      >
                        {conflict.conflict_kind === "blocked"
                          ? "Unblock & Allow"
                          : `Allow ${conflict.teacher} for ${conflict.course_code}`}
                      </Button>
                    )}
                    <Link
                      to={route.to}
                      className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-[var(--r-control)] border border-[var(--border-control)] bg-[var(--bg-elevated)] px-2.5 text-[12px] font-medium text-[var(--ink-primary)] no-underline hover:bg-[var(--surface-hover)]"
                    >
                      <span>{route.label}</span>
                      <ArrowRight size={13} aria-hidden="true" />
                    </Link>
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      )}
      <ConfirmDialog
        open={allowAllDialogOpen}
        onOpenChange={setAllowAllDialogOpen}
        title={`Allow ${notAllowlistedGroups.length} flagged teacher-course pairs?`}
        description="This saves an Allowed eligibility rule for each flagged teacher and course. Your uploaded workbook remains loaded; run the solver again after the saves complete."
        confirmLabel="Allow All Flagged"
        isPending={allowAllMutation.isPending}
        onConfirm={() => allowAllMutation.mutate(notAllowlistedGroups)}
      />

      {/* Soft Optimization Scorecard (Strictly separated from hard compliance) */}
      {showSoftScorecard && soft && (
        <div
          data-testid="soft-optimization-scorecard"
          className="rounded-[var(--r-control)] border border-[var(--border-subtle)] bg-[var(--bg-surface)]"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] px-3.5 py-2.5">
            <div className="flex items-center gap-2">
              <SlidersHorizontal
                size={15}
                className="text-[var(--accent-brand)]"
                aria-hidden="true"
              />
              <span className="text-[12.5px] font-semibold text-[var(--ink-primary)]">
                Soft Optimization Scorecard
              </span>
            </div>
            <span className="text-[11.5px] text-[var(--ink-muted)]">
              Advisory preferences only · never blocks publication
            </span>
          </div>

          <div className="grid grid-cols-2 divide-y divide-[var(--border-subtle)] sm:grid-cols-4 sm:divide-x sm:divide-y-0">
            <div className="px-3.5 py-2.5">
              <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-[var(--ink-muted)]">
                Faculty Preferences
                <RuleBadge rule="FAC-05" />
              </div>
              <div className="font-mono-tabular mt-0.5 text-[13.5px] font-semibold text-[var(--ink-primary)]">
                {soft.r8_faculty_preferences &&
                soft.r8_faculty_preferences.total_with_preferences > 0
                  ? `${soft.r8_faculty_preferences.matched_slots}/${soft.r8_faculty_preferences.total_with_preferences} (${soft.r8_faculty_preferences.satisfaction_pct ?? 0}%)`
                  : soft.r8_faculty_preferences &&
                      (soft.r8_faculty_preferences.total_with_avoided ?? 0) > 0
                    ? `${soft.r8_faculty_preferences.avoided_hits ?? 0} avoided hit`
                    : "None declared"}
                {soft.r8_faculty_preferences &&
                  soft.r8_faculty_preferences.total_with_preferences > 0 &&
                  (soft.r8_faculty_preferences.total_with_avoided ?? 0) > 0 && (
                    <span className="ml-1.5 text-[11px] font-medium text-[var(--ink-secondary)]">
                      · {soft.r8_faculty_preferences.avoided_hits ?? 0} avoided
                    </span>
                  )}
              </div>
            </div>

            <div className="px-3.5 py-2.5">
              <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-[var(--ink-muted)]">
                SUST Break Splits
                <RuleBadge rule="FAC-06" />
              </div>
              <div className="font-mono-tabular mt-0.5 text-[13.5px] font-semibold text-[var(--ink-primary)]">
                {soft.r9_sust_compactness
                  ? soft.r9_sust_compactness.sust_faculty_count > 0
                    ? `${soft.r9_sust_compactness.split_break_days} split day(s)`
                    : "0 SUST faculty"
                  : "—"}
              </div>
            </div>

            <div className="px-3.5 py-2.5">
              <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-[var(--ink-muted)]">
                Sessional Lab Pairs
                <RuleBadge rule="CRS-01" />
              </div>
              <div className="font-mono-tabular mt-0.5 flex flex-wrap items-center gap-1.5 text-[13.5px] font-semibold text-[var(--ink-primary)]">
                <span>
                  {soft.r12_sessional_pairs
                    ? soft.r12_sessional_pairs.total_two_credit_labs > 0
                      ? `${soft.r12_sessional_pairs.paired_two_credit_labs}/${soft.r12_sessional_pairs.total_two_credit_labs} paired`
                      : "0 2-cr labs"
                    : "—"}
                </span>
                {soft.r12_sessional_pairs && (
                  <Badge
                    tone={
                      soft.r12_sessional_pairs.allow_sessional_across_break
                        ? "joint"
                        : "neutral"
                    }
                    mono
                  >
                    {soft.r12_sessional_pairs.allow_sessional_across_break
                      ? "Across Break On"
                      : "Across Break Off"}
                  </Badge>
                )}
              </div>
            </div>

            <div className="px-3.5 py-2.5">
              <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-[var(--ink-muted)]">
                Single-Slot Gaps
                <RuleBadge rule="SEC-03" />
              </div>
              <div className="font-mono-tabular mt-0.5 text-[13.5px] font-semibold text-[var(--ink-primary)]">
                {typeof soft.r3_single_slot_holes === "number"
                  ? `${soft.r3_single_slot_holes} hole(s)`
                  : "—"}
              </div>
            </div>
          </div>

          {(soft.friday_classes ||
            soft.max_faculty_daily_classes ||
            soft.section_daily_classes ||
            soft.cse_lab_theory_overflow ||
            soft.online_last_resort) && (
            <div className="grid grid-cols-1 divide-y divide-[var(--border-subtle)] border-t border-[var(--border-subtle)] sm:grid-cols-2 lg:grid-cols-5 sm:divide-x sm:divide-y-0">
              {soft.friday_classes && (
                <div className="px-3.5 py-2.5">
                  <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-[var(--ink-muted)]">
                    Friday Load Minimization
                    <RuleBadge rule="CAL-04" />
                  </div>
                  <div className="font-mono-tabular mt-0.5 text-[13px] font-semibold text-[var(--ink-primary)]">
                    {soft.friday_classes.count} class(es) ({soft.friday_classes.pct}%)
                  </div>
                </div>
              )}
              {soft.max_faculty_daily_classes && (
                <div className="px-3.5 py-2.5">
                  <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-[var(--ink-muted)]">
                    Faculty Daily Load (0–4 normal)
                    <RuleBadge rule="FAC-07" />
                  </div>
                  <div className="font-mono-tabular mt-0.5 text-[13px] font-semibold text-[var(--ink-primary)]">
                    Peak {soft.max_faculty_daily_classes.max_observed}
                    {soft.max_faculty_daily_classes.cap !== null
                      ? ` / ${soft.max_faculty_daily_classes.cap} max`
                      : " classes/day"}
                    {(soft.max_faculty_daily_classes.days_at_worst_case ?? 0) > 0 && (
                      <span className="ml-1.5 text-[11px] font-medium text-[var(--sem-joint-ink)]">
                        · {soft.max_faculty_daily_classes.days_at_worst_case}d at 5
                      </span>
                    )}
                  </div>
                </div>
              )}
              {soft.section_daily_classes && (
                <div className="px-3.5 py-2.5">
                  <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-[var(--ink-muted)]">
                    Section Daily Load (2–5 target)
                    <RuleBadge rule="SEC-04" />
                  </div>
                  <div className="font-mono-tabular mt-0.5 text-[13px] font-semibold text-[var(--ink-primary)]">
                    {soft.section_daily_classes.min_active_observed}–
                    {soft.section_daily_classes.max_observed}/day
                    {soft.section_daily_classes.days_at_worst_case_six > 0 && (
                      <span className="ml-1.5 text-[11px] font-medium text-[var(--sem-joint-ink)]">
                        · {soft.section_daily_classes.days_at_worst_case_six}d at 6
                      </span>
                    )}
                    {typeof soft.section_daily_classes.edge_anchored_pct ===
                      "number" && (
                      <span className="ml-1.5 text-[11px] font-medium text-[var(--ink-secondary)]">
                        · {soft.section_daily_classes.edge_anchored_pct}% L/R
                      </span>
                    )}
                  </div>
                </div>
              )}
              {soft.cse_lab_theory_overflow && (
                <div className="px-3.5 py-2.5">
                  <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-[var(--ink-muted)]">
                    CSE Lab Theory Overflow
                    <RuleBadge rule="RM-06" />
                  </div>
                  <div className="font-mono-tabular mt-0.5 text-[13px] font-semibold text-[var(--ink-primary)]">
                    {soft.cse_lab_theory_overflow.enabled
                      ? `${soft.cse_lab_theory_overflow.overflow_classes} overflow class(es)`
                      : "Disabled"}
                  </div>
                </div>
              )}
              {soft.online_last_resort && (
                <div
                  className="px-3.5 py-2.5"
                  data-testid="scorecard-online-last-resort"
                >
                  <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-[var(--ink-muted)]">
                    Daytime Exhaustion &amp; Online Slot
                    <RuleBadge rule="CAL-05" />
                  </div>
                  <div className="font-mono-tabular mt-0.5 flex flex-wrap items-center gap-1.5 text-[13px] font-semibold text-[var(--ink-primary)]">
                    <span>
                      {soft.online_last_resort.online_sessions} online (floor{" "}
                      {soft.online_last_resort.theoretical_min_online})
                    </span>
                    <Badge
                      tone={
                        soft.online_last_resort.unused_daytime_cse_room_slots ===
                        0
                          ? "lab"
                          : "joint"
                      }
                      mono
                    >
                      {soft.online_last_resort.unused_daytime_cse_room_slots ===
                      0
                        ? "100% daytime full"
                        : `${soft.online_last_resort.unused_daytime_cse_room_slots} daytime open`}
                    </Badge>
                  </div>
                </div>
              )}
            </div>
          )}

          {soft.r6_adjunct_workload && soft.r6_adjunct_workload.length > 0 && (
            <div className="border-t border-[var(--border-subtle)] px-3.5 py-2.5">
              <div className="mb-1.5 flex flex-wrap items-center gap-1.5 text-[11px] font-medium text-[var(--ink-muted)]">
                Adjunct Distinct-Course Workload Span
                <RuleBadge rule="FAC-03" />
              </div>
              <div className="flex flex-wrap gap-1.5">
                {soft.r6_adjunct_workload.map((adj) => (
                  <Badge
                    key={adj.teacher}
                    tone={adj.in_band ? "lab" : "joint"}
                    mono
                  >
                    {adj.teacher}: {adj.distinct_course_count} crse ·{" "}
                    {adj.active_days}d
                    {adj.target_band
                      ? ` (${adj.target_band[0]}–${adj.target_band[1]}d)`
                      : ""}
                  </Badge>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Resolved Faculty Off-Days Provenance Table */}
      {hasHybridResolved && (
        <div
          data-testid="resolved-faculty-offdays-panel"
          className="rounded-[var(--r-control)] border border-[var(--border-subtle)] bg-[var(--bg-surface)]"
        >
          <button
            type="button"
            aria-expanded={offDaysExpanded}
            onClick={() => setOffDaysExpanded((v) => !v)}
            className="flex w-full items-center justify-between gap-2 px-3.5 py-2.5 text-left hover:bg-[var(--surface-hover)]"
          >
            <div className="flex flex-wrap items-center gap-2">
              {offDaysExpanded ? (
                <CaretDown size={14} aria-hidden="true" />
              ) : (
                <CaretRight size={14} aria-hidden="true" />
              )}
              <span className="text-[12.5px] font-semibold text-[var(--ink-primary)]">
                Resolved Faculty Off-Days
              </span>
              <RuleBadge rule="FAC-04" />
              <RuleBadge rule="FAC-03" />
              <Badge tone="lab" mono>
                {resolvedOffDays.filter((r) => r.provenance !== "declared").length} auto-resolved
              </Badge>
            </div>
            <span className="font-mono-tabular text-[11.5px] text-[var(--ink-muted)]">
              {resolvedOffDays.length} faculty
            </span>
          </button>

          {offDaysExpanded && (
            <div className="overflow-x-auto border-t border-[var(--border-subtle)]">
              <table className="w-full border-collapse text-left text-[12px]">
                <thead>
                  <tr className="border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[11px] font-semibold text-[var(--ink-muted)] uppercase">
                    <th className="px-3 py-2">Faculty</th>
                    <th className="px-3 py-2">Category</th>
                    <th className="px-3 py-2">Declared</th>
                    <th className="px-3 py-2">Resolved Off-Days</th>
                    <th className="px-3 py-2">Teaching Days</th>
                    <th className="px-3 py-2">Provenance</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-subtle)]">
                  {resolvedOffDays.map((entry) => (
                    <tr key={entry.acronym}>
                      <td className="font-mono-tabular px-3 py-2 font-semibold text-[var(--ink-primary)]">
                        {entry.acronym}
                      </td>
                      <td className="px-3 py-2 capitalize text-[var(--ink-secondary)]">
                        {entry.employment_type}
                      </td>
                      <td className="font-mono-tabular px-3 py-2 text-[var(--ink-secondary)]">
                        {entry.declared_off_days.length > 0
                          ? entry.declared_off_days.map((d) => d.slice(0, 3)).join(", ")
                          : "—"}
                      </td>
                      <td className="font-mono-tabular px-3 py-2 font-medium text-[var(--ink-primary)]">
                        {entry.resolved_off_days.length > 0
                          ? entry.resolved_off_days.map((d) => d.slice(0, 3)).join(", ")
                          : "—"}
                      </td>
                      <td className="font-mono-tabular px-3 py-2 text-[var(--ink-secondary)]">
                        {entry.active_teaching_days.length > 0
                          ? entry.active_teaching_days.map((d) => d.slice(0, 3)).join(", ")
                          : "0d"}
                      </td>
                      <td className="px-3 py-2">
                        <Badge
                          tone={
                            entry.provenance === "declared"
                              ? "neutral"
                              : entry.provenance === "partial_hybrid"
                                ? "joint"
                                : "theory"
                          }
                          mono
                        >
                          {entry.provenance}
                        </Badge>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
