import {
  Clock,
  Lock,
  Sliders,
  Sparkle,
  WarningCircle,
} from "@phosphor-icons/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { motion, useReducedMotion } from "motion/react";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import {
  LedgerErrorRecovery,
  LedgerTableSkeleton,
} from "@/components/ui/AsyncStates";
import { AnimatedTabs } from "@/components/ui/AnimatedTabs";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { RulerSlider } from "@/components/ui/RulerSlider";
import { StickyDirtyBar } from "@/components/ui/StickyDirtyBar";
import { Switch } from "@/components/ui/Switch";
import { AdminPageHeader } from "@/features/admin/components/AdminPageHeader";
import { resolveMiddayBreak } from "@/core/utils/breakPolicy";
import {
  gapsAfter,
  MAX_GAP_MINUTES,
  slotLength,
  slotMoves,
  withGapAfter,
  withSlotLength,
} from "@/core/utils/slotTimes";
import { ClassesPerWeekCard } from "@/features/admin/components/ClassesPerWeekCard";
import { MinutesInput, SlotTimesQuickSetup } from "@/features/admin/components/SlotTimesEditor";
import { fetchRoutines } from "@/features/routine/services/routineService";
import { ClockTime } from "@/core/utils/clockTime";
import { ACADEMIC_WEEK_DAYS } from "@/features/admin/services/facultyService";
import {
  changeSlotTimes,
  fetchTimetableSettings,
  ONLINE_SLOT_COL,
  ONLINE_SLOT_IDX,
  partitionPeriods,
  REGULAR_PERIOD_COLS,
  resolveEffectiveFridayJummahPeriod,
  saveTimetableSettings,
  setOnlineSlotEnabled,
  setRegularSlotCount,
  suggestFridayJummahPeriod,
  syncFridayJummahBlock,
  WEIGHT_PRESETS,
  type PeriodDefinition,
  type SolverWeights,
  type TimetableSettingsRecord,
} from "@/features/admin/services/settingsService";
import {
  OTHER_DEPARTMENTS_HELP,
  OTHER_DEPARTMENTS_OPTIONS,
  OTHER_DEPARTMENTS_TITLE,
  otherDepartmentsStatus,
} from "@/features/routine/services/otherDepartments";
import { useAuth } from "@/features/auth/AuthProvider";
import { RuleBadge } from "@/components/ui/RuleBadge";
import { RULES, getDomain } from "@/core/rules/ruleRegistry";
import { cn } from "@/lib/utils";

type SettingsTabId = "clock" | "rules" | "weights";

/** Registry order already groups rules by domain. */
const LEDGER_RULES = RULES.filter((rule) => rule.status === "active");

const WEIGHT_LABELS: ReadonlyArray<{
  key: keyof SolverWeights;
  /** Canonical rule this weight tunes; null when no solver rule reads it. */
  ruleId: string | null;
  title: string;
  hint: string;
  max?: number;
  step?: number;
  majorEvery?: number;
  fallback?: number;
}> = [
  {
    key: "friday_penalty",
    ruleId: "CAL-04",
    title: "Minimize Friday Classes",
    hint: "Strongly avoids placing classes on Friday whenever feasible, while keeping hard feasibility intact.",
    max: 100,
    step: 5,
    majorEvery: 25,
    fallback: 45,
  },
  {
    key: "different_days",
    ruleId: "CRS-03",
    title: "Spread Across Different Days",
    hint: "Penalizes placing repeat sessions of the same course on the same day.",
  },
  {
    key: "compactness",
    ruleId: "SEC-05",
    title: "Schedule Compactness",
    hint: "Groups a section's classes into fewer teaching days.",
  },
  {
    key: "spread",
    ruleId: null,
    title: "Balanced Daily Load",
    hint: "Saved with the settings, but the current solver does not use it.",
  },
  {
    key: "late_slot",
    ruleId: "CAL-06",
    title: "Avoid Late Afternoon Slots",
    hint: "Discourages classes in the last period of the day.",
  },
];

export function TimetableSettingsPage() {
  const { isDevPreview } = useAuth();
  const queryClient = useQueryClient();
  const prefersReducedMotion = useReducedMotion() ?? false;

  const [activeTab, setActiveTab] = useState<SettingsTabId>("clock");
  const [draft, setDraft] = useState<TimetableSettingsRecord | null>(null);
  /** Classes students see at the old times, when a save would change those times. */
  const [publishedAtOldTimes, setPublishedAtOldTimes] = useState<number | null>(null);
  const [discardDialogOpen, setDiscardDialogOpen] = useState(false);

  const {
    data: savedSettings,
    isLoading,
    isError,
    error,
    refetch,
  } = useQuery({
    queryKey: ["admin-timetable-settings", isDevPreview],
    queryFn: () => fetchTimetableSettings(isDevPreview),
    retry: false,
  });

  useEffect(() => {
    if (savedSettings) {
      setDraft(structuredClone(savedSettings));
    }
  }, [savedSettings]);

  const { regularPeriods, onlinePeriod } = useMemo(
    () =>
      draft
        ? partitionPeriods(draft)
        : { regularPeriods: [], onlinePeriod: null },
    [draft],
  );

  const middayBreak = useMemo(
    () => resolveMiddayBreak(draft?.periods ?? []),
    [draft?.periods],
  );

  const gapAfter = useMemo(() => gapsAfter(draft?.periods ?? []), [draft?.periods]);

  const effectiveJummahPeriod = useMemo(
    () => (draft ? resolveEffectiveFridayJummahPeriod(draft) : null),
    [draft],
  );

  const recommendedJummahPeriod = useMemo(
    () => suggestFridayJummahPeriod(regularPeriods),
    [regularPeriods],
  );

  const isDirty = useMemo(() => {
    if (!draft || !savedSettings) return false;
    return JSON.stringify(draft) !== JSON.stringify(savedSettings);
  }, [draft, savedSettings]);

  const validationError = useMemo(() => {
    if (!draft) return null;
    const periodError = ClockTime.validateMonotonicPeriods(draft.periods);
    if (periodError) return periodError;
    if (draft.working_days.length === 0) {
      return "Select at least one active working day.";
    }
    return null;
  }, [draft]);

  const saveMutation = useMutation({
    mutationFn: async ({
      next,
      moveClasses,
    }: {
      next: TimetableSettingsRecord;
      moveClasses: boolean;
    }) => {
      // Times and published classes change in one step, before the other settings.
      const moved = moveClasses
        ? await changeSlotTimes(savedSettings?.periods ?? [], next, isDevPreview)
        : 0;
      return { persisted: await saveTimetableSettings(next, isDevPreview), moved };
    },
    onSuccess: ({ persisted, moved }) => {
      setPublishedAtOldTimes(null);
      if (moved > 0) {
        void queryClient.invalidateQueries({ queryKey: ["admin-routines"] });
        void queryClient.invalidateQueries({ queryKey: ["admin-routine-archive"] });
      }
      queryClient.setQueryData<TimetableSettingsRecord>(
        ["admin-timetable-settings", isDevPreview],
        structuredClone(persisted),
      );
      void queryClient.invalidateQueries({
        queryKey: ["admin-timetable-settings"],
      });
      void queryClient.invalidateQueries({
        queryKey: ["admin-dashboard-counts"],
      });
      void queryClient.invalidateQueries({
        queryKey: ["admin-engine-baseline-config"],
      });
      setDraft(structuredClone(persisted));
      toast.success(
        moved > 0
          ? `Saved timetable settings and moved ${moved} published classes`
          : "Saved timetable settings",
      );
    },
    onError: (err) => {
      toast.error("Could not save timetable settings", {
        description:
          err instanceof Error ? err.message : "Database upsert failed.",
      });
    },
  });

  const handleSave = async () => {
    if (!draft || saveMutation.isPending) return;
    if (validationError) {
      toast.error(validationError);
      return;
    }
    const moves = slotMoves(savedSettings?.periods ?? [], draft.periods);
    if (moves.length > 0) {
      try {
        const routines = await queryClient.fetchQuery({
          queryKey: ["admin-routines", isDevPreview],
          queryFn: () => fetchRoutines(isDevPreview),
        });
        const starts = new Set(moves.map((m) => m.from_start));
        const affected = routines.filter(
          (r) => r.is_active !== false && starts.has(ClockTime.toHm(r.time_start)),
        ).length;
        if (affected > 0) {
          setPublishedAtOldTimes(affected);
          return;
        }
      } catch (err) {
        toast.error("Could not check the published routine, so nothing was saved", {
          description: err instanceof Error ? err.message : undefined,
        });
        return;
      }
    }
    saveMutation.mutate({ next: draft, moveClasses: false });
  };

  const handleDiscard = () => {
    if (!savedSettings) return;
    setDraft(structuredClone(savedSettings));
    setDiscardDialogOpen(false);
    toast.message("Reverted unsaved settings edits");
  };

  const toggleWorkingDay = (day: string) => {
    setDraft((prev) => {
      if (!prev) return prev;
      const exists = prev.working_days.includes(day);
      const rawNext = exists
        ? prev.working_days.filter((d) => d !== day)
        : [...prev.working_days, day];
      const ordered = ACADEMIC_WEEK_DAYS.filter((d) => rawNext.includes(d));
      return { ...prev, working_days: ordered };
    });
  };

  const withPeriodsAndJummahSync = (
    prev: TimetableSettingsRecord,
    nextPeriods: PeriodDefinition[],
    notifyOnSync = false,
  ): TimetableSettingsRecord => {
    const currentJummah = resolveEffectiveFridayJummahPeriod(prev);
    const recommended = suggestFridayJummahPeriod(nextPeriods);
    if (
      currentJummah !== null &&
      recommended !== null &&
      recommended !== currentJummah
    ) {
      if (notifyOnSync) {
        toast.message(
          `Updated Friday Jummah break to Period ${recommended} to match the prayer window`,
        );
      }
      return {
        ...prev,
        periods: nextPeriods,
        friday_jummah_period: recommended,
        friday_no_p4: recommended === 4,
        blocked_periods: syncFridayJummahBlock(
          recommended,
          prev.blocked_periods,
          currentJummah,
        ),
      };
    }
    return { ...prev, periods: nextPeriods };
  };

  const updatePeriodTime = (
    idx: number,
    field: "start" | "end",
    raw: string,
  ) => {
    setDraft((prev) => {
      if (!prev) return prev;
      const nextPeriods = prev.periods.map((p) => {
        if (p.idx !== idx) return p;
        const updated = { ...p, [field]: raw };
        return {
          ...updated,
          label: `${updated.start}-${updated.end}`,
        };
      });
      return withPeriodsAndJummahSync(prev, nextPeriods, false);
    });
  };

  const repairAllPeriodClocks = () => {
    setDraft((prev) => {
      if (!prev) return prev;
      const repaired = ClockTime.repairSequence(prev.periods).map((p, i) => ({
        ...p,
        label: `${p.start}-${p.end}`,
        col:
          p.col ||
          (p.idx >= ONLINE_SLOT_IDX
            ? ONLINE_SLOT_COL
            : (REGULAR_PERIOD_COLS[i] ?? "K")),
      }));
      toast.message("Normalized 24-hour teaching sequence");
      return withPeriodsAndJummahSync(prev, repaired, false);
    });
  };

  const toggleExcludedPeriod = (idx: number) => {
    setDraft((prev) => {
      if (!prev) return prev;
      const exists = prev.excluded_periods.includes(idx);
      const next = exists
        ? prev.excluded_periods.filter((n) => n !== idx)
        : [...prev.excluded_periods, idx].sort((a, b) => a - b);
      return { ...prev, excluded_periods: next };
    });
  };

  const selectFridayJummahPeriod = (nextPeriod: number | null) => {
    setDraft((prev) => {
      if (!prev) return prev;
      const previousPeriod = resolveEffectiveFridayJummahPeriod(prev);
      return {
        ...prev,
        friday_jummah_period: nextPeriod,
        friday_no_p4: nextPeriod === 4,
        blocked_periods: syncFridayJummahBlock(
          nextPeriod,
          prev.blocked_periods,
          previousPeriod,
        ),
      };
    });
  };

  const toggleBlockedCell = (day: string, periodIdx: number) => {
    setDraft((prev) => {
      if (!prev) return prev;
      const currentJummah = resolveEffectiveFridayJummahPeriod(prev);
      if (day === "Friday" && currentJummah !== null && periodIdx === currentJummah) {
        return prev;
      }
      const dayList = prev.blocked_periods[day] ?? [];
      const exists = dayList.includes(periodIdx);
      const nextDayList = exists
        ? dayList.filter((n) => n !== periodIdx)
        : [...dayList, periodIdx].sort((a, b) => a - b);
      const nextBlocked = { ...prev.blocked_periods };
      if (nextDayList.length > 0) {
        nextBlocked[day] = nextDayList;
      } else {
        delete nextBlocked[day];
      }
      return {
        ...prev,
        blocked_periods: syncFridayJummahBlock(
          currentJummah,
          nextBlocked,
          currentJummah,
        ),
      };
    });
  };

  const tabs: Array<{
    id: SettingsTabId;
    label: string;
    icon: typeof Clock;
  }> = [
    { id: "clock", label: "Term Clock & Daily Grid", icon: Clock },
    { id: "rules", label: "Committee Rules & Blocked Slots", icon: Lock },
    { id: "weights", label: "Optimization Weights", icon: Sliders },
  ];

  return (
    <div className={cn("space-y-4", isDirty && "pb-10")}>
      <AdminPageHeader
        title="Timetable Settings"
        subtitle="Departmental schedule policy controlling term clocks, daily on-campus slots, optional online slots, blocked windows, and optimization weights."
        actions={
          draft ? (
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone="neutral" mono>
                {regularPeriods.length}-Slot On-Campus
              </Badge>
              <Badge tone={draft.allow_online_periods ? "joint" : "neutral"} mono>
                {draft.allow_online_periods
                  ? "Online Slot Enabled"
                  : "Online Slot Off"}
              </Badge>
              <Badge tone={effectiveJummahPeriod !== null ? "pine" : "neutral"}>
                {effectiveJummahPeriod !== null
                  ? `Fri P${effectiveJummahPeriod} Jummah`
                  : "Friday Jummah Off"}
              </Badge>
            </div>
          ) : undefined
        }
      >
        {!isLoading && draft && !isError && (
          <AnimatedTabs<SettingsTabId>
            value={activeTab}
            onValueChange={setActiveTab}
            ariaLabel="Timetable settings sections"
            idPrefix="settings-sections"
            variant="underline"
            tabs={tabs.map((tab) => {
              const Icon = tab.icon;
              return {
                value: tab.id,
                label: tab.label,
                icon: (
                  <Icon
                    size={15}
                    className={tab.id === "weights" ? "icon-action-settings" : undefined}
                  />
                ),
              };
            })}
          />
        )}
      </AdminPageHeader>

      {isLoading || !draft ? (
        <LedgerTableSkeleton rows={5} label="Loading timetable settings" />
      ) : isError ? (
        <LedgerErrorRecovery
          title="Could not load timetable settings"
          message={
            error instanceof Error ? error.message : "Supabase query failed."
          }
          onRetry={() => void refetch()}
        />
      ) : (
        <>
          {validationError && (
            <div
              role="alert"
              className="shake-error flex items-start gap-2.5 rounded-[var(--r-control)] border border-[var(--sem-conflict-border)] bg-[var(--sem-conflict-bg)] px-3.5 py-2.5 text-[13px] text-[var(--sem-conflict-ink)]"
            >
              <WarningCircle
                size={16}
                className="mt-0.5 shrink-0"
                aria-hidden="true"
              />
              <span>{validationError}</span>
            </div>
          )}

          <motion.div
            key={activeTab}
            initial={prefersReducedMotion ? false : { opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            transition={
              prefersReducedMotion
                ? { duration: 0 }
                : { duration: 0.15, ease: [0.16, 1, 0.3, 1] }
            }
          >
          {activeTab === "clock" && (
            <div className="space-y-4">
              <section className="ledger-card p-5">
                <div className="max-w-[320px]">
                  <label
                    htmlFor="settings-semester-label"
                    className="mb-1.5 block text-[12.5px] font-medium text-[var(--ink-primary)]"
                  >
                    Semester
                  </label>
                  <input
                    id="settings-semester-label"
                    type="text"
                    value={draft.semester_label ?? ""}
                    onChange={(e) =>
                      setDraft((prev) =>
                        prev
                          ? { ...prev, semester_label: e.target.value }
                          : prev,
                      )
                    }
                    placeholder="e.g. Spring 2026"
                    className="h-[38px] w-full rounded-[var(--r-control)] border border-[var(--border-control)] bg-[var(--bg-elevated)] px-3 text-[13.5px] text-[var(--ink-primary)] focus:border-[var(--ink-primary)] focus:outline-none"
                  />
                </div>

              </section>

              <ClassesPerWeekCard
                table={draft.classes_per_week}
                onChange={(classes_per_week) =>
                  setDraft((prev) => (prev ? { ...prev, classes_per_week } : prev))
                }
              />

              <section className="ledger-card p-5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="text-[15px] font-semibold text-[var(--ink-primary)]">
                      Active Departmental Teaching Days
                    </h2>
                    <p className="mt-0.5 text-[12.5px] text-[var(--ink-secondary)]">
                      Days enabled for solver placement across the 7-day academic
                      calendar.
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {ACADEMIC_WEEK_DAYS.map((day) => {
                      const active = draft.working_days.includes(day);
                      return (
                        <button
                          key={day}
                          type="button"
                          aria-pressed={active}
                          onClick={() => toggleWorkingDay(day)}
                          className={cn(
                            "h-8 rounded-[var(--r-control)] border px-2.5 text-[12px] font-medium transition-colors",
                            active
                              ? "border-[var(--accent-brand)] bg-[var(--accent-brand-soft)] text-[var(--accent-brand)]"
                              : "border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--ink-secondary)] hover:bg-[var(--surface-hover)]",
                          )}
                        >
                          {day.slice(0, 3)}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </section>

              {/* Regular Daily On-Campus Slots (6-Slot vs 7-Slot, decoupled from Online Slot) */}
              <section className="ledger-card space-y-4 p-5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-[15px] font-semibold text-[var(--ink-primary)]">
                        Slot Times
                      </h2>
                      <RuleBadge rule="CAL-01" />
                    </div>
                    <p className="mt-0.5 text-[12.5px] text-[var(--ink-secondary)]">
                      Set once here. The website, the solver and the Excel file all use
                      these times.
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <div
                      role="group"
                      aria-label="Regular on-campus daily slots"
                      className="inline-flex items-center gap-1 rounded-[var(--r-control)] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-0.5"
                    >
                      <Button
                        variant={
                          regularPeriods.length === 6 ? "primary" : "ghost"
                        }
                        size="sm"
                        aria-pressed={regularPeriods.length === 6}
                        onClick={() =>
                          setDraft((prev) =>
                            prev ? setRegularSlotCount(prev, 6) : prev,
                          )
                        }
                      >
                        6-Slot Grid
                      </Button>
                      <Button
                        variant={
                          regularPeriods.length >= 7 ? "primary" : "ghost"
                        }
                        size="sm"
                        aria-pressed={regularPeriods.length >= 7}
                        onClick={() =>
                          setDraft((prev) =>
                            prev ? setRegularSlotCount(prev, 7) : prev,
                          )
                        }
                      >
                        7-Slot Grid
                      </Button>
                    </div>
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={repairAllPeriodClocks}
                    >
                      <Sparkle size={14} aria-hidden="true" />
                      <span>Repair 24h Clocks</span>
                    </Button>
                  </div>
                </div>

                <SlotTimesQuickSetup
                  periods={draft.periods}
                  onFill={(periods) =>
                    setDraft((prev) =>
                      prev ? withPeriodsAndJummahSync(prev, periods, true) : prev,
                    )
                  }
                />

                {/* Visual Daily Period Timeline Strip */}
                <div
                  data-testid="settings-daily-timeline-strip"
                  className="rounded-[var(--r-control)] border border-[var(--border-subtle)] bg-[var(--bg-canvas)]/65 p-3"
                >
                  <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-[11.5px]">
                    <span className="font-semibold text-[var(--ink-primary)]">
                      Daily Slot Timeline (Click a slot to edit its clock)
                    </span>
                    <div className="flex flex-wrap items-center gap-2 text-[11px] text-[var(--ink-muted)]">
                      {effectiveJummahPeriod !== null && (
                        <span className="font-mono-tabular text-[var(--sem-conflict-ink)]">
                          Fri P{effectiveJummahPeriod} Jummah Lock
                        </span>
                      )}
                      {draft.allow_online_periods && onlinePeriod && (
                        <span className="font-mono-tabular text-[var(--sem-joint-ink)]">
                          Online P{onlinePeriod.idx} ({onlinePeriod.col})
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-stretch gap-1.5">
                    {regularPeriods.map((period) => {
                      const isExcluded = draft.excluded_periods.includes(
                        period.idx,
                      );
                      return (
                        <div key={period.idx} className="contents">
                          <button
                            type="button"
                            onClick={() => {
                              const input = document.getElementById(
                                `period-start-${period.idx}`,
                              );
                              input?.scrollIntoView({
                                behavior: "smooth",
                                block: "center",
                              });
                              input?.focus();
                            }}
                            className={cn(
                              "flex min-w-[82px] flex-1 flex-col items-start rounded-[5px] border px-2.5 py-1.5 text-left transition-colors hover:border-[var(--accent-brand)]",
                              isExcluded
                                ? "border-dashed border-[var(--border-subtle)] bg-[var(--bg-surface)] opacity-60"
                                : "border-[var(--border-subtle)] bg-[var(--bg-elevated)]",
                            )}
                          >
                            <span className="font-mono-tabular text-[11.5px] font-semibold text-[var(--ink-primary)]">
                              P{period.idx} · {period.col}
                            </span>
                            <span className="font-mono-tabular text-[10.5px] text-[var(--ink-muted)]">
                              {period.start}–{period.end}
                            </span>
                          </button>
                          {middayBreak.afterPeriodIdx === period.idx && (
                            <div
                              data-testid="timeline-break-block"
                              className="flex flex-col items-center justify-center rounded-[5px] border border-dashed border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-center"
                              title={`Break (${middayBreak.start}–${middayBreak.end})`}
                            >
                              <span className="font-mono-tabular text-[10.5px] font-semibold text-[var(--ink-secondary)]">
                                Break
                              </span>
                              <span className="font-mono-tabular text-[10px] text-[var(--ink-muted)]">
                                {middayBreak.start}–{middayBreak.end}
                              </span>
                            </div>
                          )}
                        </div>
                      );
                    })}
                    {draft.allow_online_periods && onlinePeriod && (
                      <div className="flex min-w-[92px] flex-col items-start rounded-[5px] border border-[var(--sem-joint-border)] bg-[var(--sem-joint-bg)] px-2.5 py-1.5 text-left">
                        <span className="font-mono-tabular text-[11.5px] font-semibold text-[var(--sem-joint-ink)]">
                          P{onlinePeriod.idx} · {onlinePeriod.col}
                        </span>
                        <span className="font-mono-tabular text-[10.5px] text-[var(--sem-joint-ink)]">
                          {onlinePeriod.start}–{onlinePeriod.end}
                        </span>
                      </div>
                    )}
                  </div>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full border-collapse text-left text-[13px]">
                    <thead>
                      <tr className="border-b border-[var(--border-subtle)] text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--ink-muted)]">
                        <th className="py-2 pr-3">Period</th>
                        <th className="py-2 pr-3">Excel Col</th>
                        <th className="py-2 pr-3">Start (HH:MM)</th>
                        <th className="py-2 pr-3">End (HH:MM)</th>
                        <th className="py-2 pr-3">Length (min)</th>
                        <th className="py-2 pr-3">Gap After (min)</th>
                        <th className="py-2 text-right">Excluded</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--border-subtle)]">
                      {regularPeriods.map((period, i) => {
                        const isExcluded = draft.excluded_periods.includes(
                          period.idx,
                        );
                        return (
                          <tr key={period.idx}>
                            <td className="font-mono-tabular py-2.5 pr-3 font-semibold text-[var(--ink-primary)]">
                              P{period.idx}
                            </td>
                            <td className="py-2.5 pr-3">
                              <Badge tone="neutral" mono>
                                Col {period.col}
                              </Badge>
                            </td>
                            <td className="py-2.5 pr-3">
                              <input
                                id={`period-start-${period.idx}`}
                                type="text"
                                aria-label={`Period ${period.idx} start time`}
                                value={period.start}
                                onChange={(e) =>
                                  updatePeriodTime(
                                    period.idx,
                                    "start",
                                    e.target.value,
                                  )
                                }
                                className="font-mono-tabular h-8 w-[108px] rounded-[var(--r-control)] border border-[var(--border-control)] bg-[var(--bg-elevated)] px-2.5 text-[13px] text-[var(--ink-primary)] focus:border-[var(--ink-primary)] focus:outline-none"
                              />
                            </td>
                            <td className="py-2.5 pr-3">
                              <input
                                type="text"
                                aria-label={`Period ${period.idx} end time`}
                                value={period.end}
                                onChange={(e) =>
                                  updatePeriodTime(
                                    period.idx,
                                    "end",
                                    e.target.value,
                                  )
                                }
                                className="font-mono-tabular h-8 w-[108px] rounded-[var(--r-control)] border border-[var(--border-control)] bg-[var(--bg-elevated)] px-2.5 text-[13px] text-[var(--ink-primary)] focus:border-[var(--ink-primary)] focus:outline-none"
                              />
                            </td>
                            <td className="py-2.5 pr-3">
                              <MinutesInput
                                label={`Slot ${period.idx} length in minutes`}
                                min={30}
                                max={180}
                                value={slotLength(period)}
                                onChange={(minutes) =>
                                  setDraft((prev) =>
                                    prev
                                      ? withPeriodsAndJummahSync(
                                          prev,
                                          withSlotLength(prev.periods, period.idx, minutes),
                                        )
                                      : prev,
                                  )
                                }
                              />
                            </td>
                            <td className="py-2.5 pr-3">
                              {middayBreak.afterPeriodIdx === period.idx ? (
                                <span className="font-mono-tabular text-[12.5px] text-[var(--ink-secondary)]">
                                  Break, {middayBreak.durationMinutes}
                                </span>
                              ) : gapAfter[i] === undefined ? null : (
                                <MinutesInput
                                  label={`Gap after slot ${period.idx} in minutes`}
                                  min={0}
                                  max={MAX_GAP_MINUTES}
                                  value={gapAfter[i]!}
                                  onChange={(minutes) =>
                                    setDraft((prev) =>
                                      prev
                                        ? withPeriodsAndJummahSync(
                                            prev,
                                            withGapAfter(prev.periods, period.idx, minutes),
                                          )
                                        : prev,
                                    )
                                  }
                                />
                              )}
                            </td>
                            <td className="py-2.5 text-right">
                              <Switch
                                checked={isExcluded}
                                onCheckedChange={() =>
                                  toggleExcludedPeriod(period.idx)
                                }
                                aria-label={`Exclude period P${period.idx}`}
                              />
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </section>

              {/* Separate Optional Online Slot Configuration (Independent of the 6- vs 7-Slot Regular Grid) */}
              <section
                data-testid="online-slot-config-card"
                className="ledger-card space-y-3 p-5"
              >
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-[15px] font-semibold text-[var(--ink-primary)]">
                        Optional Online Slot Allocation
                      </h2>
                      <RuleBadge rule="CAL-05" />
                    </div>
                    <p className="mt-0.5 text-[12.5px] text-[var(--ink-secondary)]">
                      Configured separately from regular daily on-campus P1–P6 /
                      P1–P7 slots. Enables the reserved evening online lane when
                      permitted by committee policy.
                    </p>
                  </div>
                  <Switch
                    id="allow-online-slot-switch"
                    checked={draft.allow_online_periods}
                    onCheckedChange={(checked) =>
                      setDraft((prev) =>
                        prev ? setOnlineSlotEnabled(prev, checked) : prev,
                      )
                    }
                    aria-label="Allow online slot allocation"
                  />
                </div>

                {draft.allow_online_periods && onlinePeriod && (
                  <div className="flex flex-wrap items-center gap-4 rounded-[var(--r-control)] border border-[var(--border-subtle)] bg-[var(--bg-canvas)]/60 px-4 py-3 text-[13px]">
                    <div className="flex items-center gap-2">
                      <span className="font-mono-tabular font-semibold text-[var(--ink-primary)]">
                        Online (P{onlinePeriod.idx})
                      </span>
                      <Badge tone="neutral" mono>
                        Col {onlinePeriod.col}
                      </Badge>
                      <Badge tone="joint">Online Slot</Badge>
                    </div>
                    <div className="flex flex-wrap items-center gap-2.5">
                      <label
                        htmlFor="online-slot-start"
                        className="text-[12px] text-[var(--ink-secondary)]"
                      >
                        Start
                      </label>
                      <input
                        id="online-slot-start"
                        type="text"
                        aria-label="Online slot start time"
                        value={onlinePeriod.start}
                        onChange={(e) =>
                          updatePeriodTime(
                            onlinePeriod.idx,
                            "start",
                            e.target.value,
                          )
                        }
                        className="font-mono-tabular h-8 w-[104px] rounded-[var(--r-control)] border border-[var(--border-control)] bg-[var(--bg-elevated)] px-2.5 text-[13px] text-[var(--ink-primary)] focus:border-[var(--ink-primary)] focus:outline-none"
                      />
                      <label
                        htmlFor="online-slot-end"
                        className="text-[12px] text-[var(--ink-secondary)]"
                      >
                        End
                      </label>
                      <input
                        id="online-slot-end"
                        type="text"
                        aria-label="Online slot end time"
                        value={onlinePeriod.end}
                        onChange={(e) =>
                          updatePeriodTime(
                            onlinePeriod.idx,
                            "end",
                            e.target.value,
                          )
                        }
                        className="font-mono-tabular h-8 w-[104px] rounded-[var(--r-control)] border border-[var(--border-control)] bg-[var(--bg-elevated)] px-2.5 text-[13px] text-[var(--ink-primary)] focus:border-[var(--ink-primary)] focus:outline-none"
                      />
                    </div>
                  </div>
                )}
              </section>

            </div>
          )}

          {activeTab === "rules" && (
            <div className="space-y-4">
              <section className="ledger-card space-y-4 p-5">
                <div className="flex flex-wrap items-center justify-between gap-4 rounded-[var(--r-control)] border border-[var(--border-subtle)] bg-[var(--bg-canvas)]/60 px-4 py-3">
                  <div className="min-w-[220px] flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <label
                        htmlFor="friday-jummah-period-select"
                        className="block text-[14px] font-semibold text-[var(--ink-primary)]"
                      >
                        Friday Jummah Break
                      </label>
                      <RuleBadge rule="CAL-03" />
                    </div>
                    <div className="mt-0.5 text-[12.5px] text-[var(--ink-secondary)]">
                      Reserves the Friday prayer slot in the blocked matrix. Summer
                      75-min terms usually use Period 4; Winter/Fall 60-min terms
                      use Period 5.
                    </div>
                  </div>
                  <select
                    id="friday-jummah-period-select"
                    data-testid="friday-jummah-period-select"
                    aria-label="Friday Jummah Break"
                    value={
                      effectiveJummahPeriod !== null
                        ? String(effectiveJummahPeriod)
                        : ""
                    }
                    onChange={(e) => {
                      const rawVal = e.target.value.trim();
                      selectFridayJummahPeriod(
                        rawVal === "" ? null : Number.parseInt(rawVal, 10),
                      );
                    }}
                    className="font-mono-tabular h-[38px] min-w-[260px] rounded-[var(--r-control)] border border-[var(--border-control)] bg-[var(--bg-elevated)] px-3 text-[13px] text-[var(--ink-primary)] focus:border-[var(--ink-primary)] focus:outline-none"
                  >
                    <option value="">Disabled (No Jummah Block)</option>
                    {regularPeriods.map((period) => {
                      const isRec = period.idx === recommendedJummahPeriod;
                      return (
                        <option key={period.idx} value={String(period.idx)}>
                          {`Period ${period.idx} — ${ClockTime.toHm(period.start)}–${ClockTime.toHm(period.end)}${isRec ? " (Recommended for Jummah)" : ""}`}
                        </option>
                      );
                    })}
                  </select>
                </div>

                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-[15px] font-semibold text-[var(--ink-primary)]">
                      Weekly Blocked Slot Matrix
                    </h2>
                    <RuleBadge rule="CAL-03" />
                  </div>
                  <p className="mt-0.5 text-[12.5px] text-[var(--ink-secondary)]">
                    Toggle cells to block the solver from scheduling sessions on
                    specific day/period combinations.
                  </p>
                  <div className="mt-3 overflow-x-auto">
                    <table className="w-full border-collapse text-center text-[12px]">
                      <thead>
                        <tr className="border-b border-[var(--border-subtle)] text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--ink-muted)]">
                          <th className="py-2 pr-3 text-left">Day</th>
                          {draft.periods.map((p) => (
                            <th
                              key={p.idx}
                              className="px-1.5 py-2 font-mono-tabular"
                            >
                              {p.idx >= ONLINE_SLOT_IDX ? `OL P${p.idx}` : `P${p.idx}`}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[var(--border-subtle)]">
                        {ACADEMIC_WEEK_DAYS.map((day) => {
                          const dayWorking = draft.working_days.includes(day);
                          return (
                            <tr
                              key={day}
                              className={cn(!dayWorking && "opacity-55")}
                            >
                              <td className="py-2 pr-3 text-left font-medium text-[var(--ink-primary)]">
                                {day}
                              </td>
                              {draft.periods.map((p) => {
                                const blocked = Boolean(
                                  draft.blocked_periods[day]?.includes(p.idx),
                                );
                                const isJummahLocked =
                                  day === "Friday" &&
                                  effectiveJummahPeriod !== null &&
                                  p.idx === effectiveJummahPeriod;
                                return (
                                  <td key={p.idx} className="px-1.5 py-1.5">
                                    <button
                                      type="button"
                                      disabled={isJummahLocked}
                                      aria-pressed={blocked}
                                      aria-label={`${day} P${p.idx} ${
                                        blocked ? "blocked" : "open"
                                      }`}
                                      onClick={() =>
                                        toggleBlockedCell(day, p.idx)
                                      }
                                      className={cn(
                                        "h-8 w-full min-w-[54px] rounded-[5px] border font-mono-tabular text-[11.5px] font-medium transition-colors",
                                        blocked
                                          ? "border-[var(--sem-conflict-border)] bg-[var(--sem-conflict-bg)] text-[var(--sem-conflict-ink)]"
                                          : "border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--ink-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--ink-primary)]",
                                        isJummahLocked && "cursor-not-allowed",
                                      )}
                                    >
                                      {isJummahLocked
                                        ? "Jummah"
                                        : blocked
                                          ? "Blocked"
                                          : "Open"}
                                    </button>
                                  </td>
                                );
                              })}
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              </section>

              <section
                data-testid="schedule-external-cohorts-section"
                className="ledger-card space-y-3 p-5"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-[15px] font-semibold text-[var(--ink-primary)]">
                        {OTHER_DEPARTMENTS_TITLE}
                      </h2>
                      <RuleBadge rule="SEC-06" />
                    </div>
                    <p className="mt-0.5 text-[12.5px] text-[var(--ink-secondary)]">
                      {OTHER_DEPARTMENTS_HELP}
                    </p>
                  </div>
                  <Badge
                    tone={draft.schedule_external_cohorts ? "lab" : "neutral"}
                    data-testid="schedule-external-cohorts-status-badge"
                  >
                    {otherDepartmentsStatus(Boolean(draft.schedule_external_cohorts))}
                  </Badge>
                </div>

                <div
                  role="group"
                  aria-label={OTHER_DEPARTMENTS_TITLE}
                  className="grid gap-3 md:grid-cols-2"
                >
                  {OTHER_DEPARTMENTS_OPTIONS.map((opt) => {
                    const selected =
                      Boolean(draft.schedule_external_cohorts) === opt.value;
                    return (
                      <button
                        key={String(opt.value)}
                        type="button"
                        data-testid={
                          opt.value
                            ? "external-cohorts-schedule-btn"
                            : "external-cohorts-leave-out-btn"
                        }
                        aria-pressed={selected}
                        onClick={() =>
                          setDraft((prev) =>
                            prev
                              ? {
                                  ...prev,
                                  schedule_external_cohorts: opt.value,
                                }
                              : prev,
                          )
                        }
                        className={cn(
                          "rounded-[var(--r-control)] border p-3.5 text-left transition-colors",
                          selected
                            ? "border-[var(--accent-brand)] bg-[var(--accent-brand-soft)]"
                            : "border-[var(--border-subtle)] bg-[var(--bg-elevated)] hover:bg-[var(--surface-hover)]",
                        )}
                      >
                        <div className="text-[13px] font-semibold text-[var(--ink-primary)]">
                          {opt.title}
                        </div>
                        <p className="mt-1 text-[12px] leading-[1.45] text-[var(--ink-secondary)]">
                          {opt.desc}
                        </p>
                      </button>
                    );
                  })}
                </div>
              </section>

              <section
                data-testid="allow-theory-in-cse-labs-section"
                className="ledger-card space-y-3 p-5"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-[15px] font-semibold text-[var(--ink-primary)]">
                        CSE Theory Overflow in CSE Labs
                      </h2>
                      <RuleBadge rule="RM-06" />
                    </div>
                    <p className="mt-0.5 text-[12.5px] text-[var(--ink-secondary)]">
                      Allow CSE theory courses to use remaining free slots in
                      CSE computer labs strictly after all sessional/lab
                      requirements are placed. Sessional/lab courses always get
                      first priority and are never displaced.
                    </p>
                  </div>
                  <Badge
                    tone={draft.allow_theory_in_cse_labs ? "lab" : "neutral"}
                    data-testid="allow-theory-in-cse-labs-status-badge"
                  >
                    {draft.allow_theory_in_cse_labs
                      ? "Overflow Enabled"
                      : "Classrooms Only"}
                  </Badge>
                </div>

                <div
                  role="group"
                  aria-label="CSE Theory Overflow in CSE Labs"
                  className="grid gap-3 md:grid-cols-2"
                >
                  {[
                    {
                      value: false,
                      testId: "cse-lab-overflow-off-btn",
                      title: "Classrooms Only (Default)",
                      desc: "Keep all CSE theory classes strictly in general classrooms and gallery halls; reserve CSE labs exclusively for sessionals.",
                    },
                    {
                      value: true,
                      testId: "cse-lab-overflow-on-btn",
                      title: "Allow Overflow into Free CSE Labs",
                      desc: "Place all sessional/lab courses first, then allow CSE theory courses to use leftover free CSE lab slots when classrooms fill up.",
                    },
                  ].map((opt) => {
                    const selected =
                      Boolean(draft.allow_theory_in_cse_labs) === opt.value;
                    return (
                      <button
                        key={String(opt.value)}
                        type="button"
                        data-testid={opt.testId}
                        aria-pressed={selected}
                        onClick={() =>
                          setDraft((prev) =>
                            prev
                              ? {
                                  ...prev,
                                  allow_theory_in_cse_labs: opt.value,
                                }
                              : prev,
                          )
                        }
                        className={cn(
                          "rounded-[var(--r-control)] border p-3.5 text-left transition-colors",
                          selected
                            ? "border-[var(--accent-brand)] bg-[var(--accent-brand-soft)]"
                            : "border-[var(--border-subtle)] bg-[var(--bg-elevated)] hover:bg-[var(--surface-hover)]",
                        )}
                      >
                        <div className="text-[13px] font-semibold text-[var(--ink-primary)]">
                          {opt.title}
                        </div>
                        <p className="mt-1 text-[12px] leading-[1.45] text-[var(--ink-secondary)]">
                          {opt.desc}
                        </p>
                      </button>
                    );
                  })}
                </div>
              </section>

              <section
                data-testid="match-room-sizes-section"
                className="ledger-card flex items-center justify-between gap-4 p-5"
              >
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-[15px] font-semibold text-[var(--ink-primary)]">
                      Match Rooms to Student Numbers
                    </h2>
                    <RuleBadge rule="RM-08" />
                  </div>
                  <p className="mt-0.5 text-[12.5px] text-[var(--ink-secondary)]">
                    Off: every room fits every section, and seats are ignored. On: a class only
                    gets a room with enough seats, using the numbers in Rooms and Batches.
                  </p>
                </div>
                <Switch
                  id="match-room-sizes-switch"
                  checked={draft.match_room_sizes}
                  onCheckedChange={(match_room_sizes) =>
                    setDraft((prev) => (prev ? { ...prev, match_room_sizes } : prev))
                  }
                  aria-label="Match rooms to student numbers"
                />
              </section>

              <section
                data-testid="guest-pending-availability-section"
                className="ledger-card space-y-3 p-5"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-[15px] font-semibold text-[var(--ink-primary)]">
                        Pending External / Guest Faculty Availability
                      </h2>
                      <RuleBadge rule="FAC-02" />
                    </div>
                    <p className="mt-0.5 text-[12.5px] text-[var(--ink-secondary)]">
                      Controls how Guest / External Dept faculty rows with 0
                      declared slots yet (&ldquo;To be filled in later&rdquo;)
                      are treated during preflight and solving. Declared
                      whitelists are always strictly enforced.
                    </p>
                  </div>
                  <Badge
                    tone={
                      draft.guest_pending_availability_mode ===
                      "open_until_declared"
                        ? "joint"
                        : "neutral"
                    }
                    data-testid="guest-pending-availability-badge"
                  >
                    {draft.guest_pending_availability_mode ===
                    "open_until_declared"
                      ? "Open Until Declared"
                      : "Strict Whitelist Only"}
                  </Badge>
                </div>

                <div
                  role="group"
                  aria-label="Pending External / Guest Faculty Availability"
                  className="grid gap-3 md:grid-cols-2"
                >
                  {[
                    {
                      value: "strict_whitelist" as const,
                      testId: "guest-pending-strict-btn",
                      title: "Strict Whitelist Only (Default)",
                      desc: "Guest faculty with 0 declared slots are treated as having zero availability and blocked before solving.",
                    },
                    {
                      value: "open_until_declared" as const,
                      testId: "guest-pending-open-btn",
                      title: "Open Until Declared",
                      desc: "Allows pending external faculty rows (with empty slots) to solve without false infeasibility until their slots are entered.",
                    },
                  ].map((opt) => {
                    const selected =
                      (draft.guest_pending_availability_mode ??
                        "strict_whitelist") === opt.value;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        data-testid={opt.testId}
                        aria-pressed={selected}
                        onClick={() =>
                          setDraft((prev) =>
                            prev
                              ? {
                                  ...prev,
                                  guest_pending_availability_mode: opt.value,
                                }
                              : prev,
                          )
                        }
                        className={cn(
                          "rounded-[var(--r-control)] border p-3.5 text-left transition-colors",
                          selected
                            ? "border-[var(--accent-brand)] bg-[var(--accent-brand-soft)]"
                            : "border-[var(--border-subtle)] bg-[var(--bg-elevated)] hover:bg-[var(--surface-hover)]",
                        )}
                      >
                        <div className="text-[13px] font-semibold text-[var(--ink-primary)]">
                          {opt.title}
                        </div>
                        <p className="mt-1 text-[12px] leading-[1.45] text-[var(--ink-secondary)]">
                          {opt.desc}
                        </p>
                      </button>
                    );
                  })}
                </div>
              </section>

              <section className="ledger-card overflow-hidden">
                <div className="border-b border-[var(--border-subtle)] px-5 py-3.5">
                  <h2 className="text-[15px] font-semibold text-[var(--ink-primary)]">
                    Routine Committee Policy Ledger
                  </h2>
                  <p className="mt-0.5 text-[12px] text-[var(--ink-secondary)]">
                    Every rule the system enforces, grouped by the seven policy
                    domains.
                  </p>
                </div>
                <div className="divide-y divide-[var(--border-subtle)]">
                  {LEDGER_RULES.map((rule) => (
                    <div
                      key={rule.id}
                      data-testid={`policy-ledger-${rule.id}`}
                      className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 text-[13px]"
                    >
                      <div className="flex min-w-0 flex-1 basis-full items-start gap-3 sm:basis-0">
                        <RuleBadge rule={rule} className="shrink-0" />
                        <div className="min-w-0">
                          <div className="font-medium text-[var(--ink-primary)]">
                            {rule.title}
                          </div>
                          <p className="mt-0.5 text-[12px] leading-[1.45] text-[var(--ink-secondary)]">
                            {rule.summary}
                          </p>
                        </div>
                      </div>
                      <span className="shrink-0 text-[12px] text-[var(--ink-muted)]">
                        {getDomain(rule.domain).title}
                      </span>
                    </div>
                  ))}
                </div>
              </section>
            </div>
          )}

          {activeTab === "weights" && (
            <section className="ledger-card space-y-5 p-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-[15px] font-semibold text-[var(--ink-primary)]">
                    CP-SAT Soft Objective Weights
                  </h2>
                  <p className="mt-0.5 text-[12.5px] text-[var(--ink-secondary)]">
                    Adjust trade-offs between Friday load, multi-day spacing,
                    fewer teaching days, and late-slot avoidance.
                  </p>
                </div>

                <div className="flex flex-wrap gap-1.5">
                  {(
                    Object.entries(WEIGHT_PRESETS) as Array<
                      [
                        keyof typeof WEIGHT_PRESETS,
                        (typeof WEIGHT_PRESETS)[keyof typeof WEIGHT_PRESETS],
                      ]
                    >
                  ).map(([presetKey, preset]) => (
                    <Button
                      key={presetKey}
                      variant="secondary"
                      size="sm"
                      onClick={() =>
                        setDraft((prev) =>
                          prev
                            ? { ...prev, weights: { ...preset.weights } }
                            : prev,
                        )
                      }
                    >
                      {preset.label}
                    </Button>
                  ))}
                </div>
              </div>

              <div className="grid gap-4 md:grid-cols-2">
                {WEIGHT_LABELS.map((item) => {
                  const maxVal = item.max ?? 20;
                  const stepVal = item.step ?? 1;
                  const majorVal = item.majorEvery ?? 5;
                  const val = draft.weights[item.key] ?? item.fallback ?? 0;
                  return (
                    <div
                      key={item.key}
                      className="rounded-[var(--r-control)] border border-[var(--border-subtle)] bg-[var(--bg-canvas)]/55 p-4"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="flex flex-wrap items-center gap-2 text-[13.5px] font-semibold text-[var(--ink-primary)]">
                          {item.title}
                          {item.ruleId && <RuleBadge rule={item.ruleId} />}
                        </span>
                        <span className="font-mono-tabular rounded-[4px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 py-0.5 text-[12px] font-semibold text-[var(--accent-brand)]">
                          {val}
                        </span>
                      </div>
                      <p className="mt-1 text-[12px] text-[var(--ink-secondary)]">
                        {item.hint}
                      </p>
                      <div
                        data-testid={`weight-bar-${item.key}`}
                        className="mt-2.5 mb-3 h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg-surface)]"
                        aria-hidden="true"
                      >
                        <div
                          className="h-full bg-[var(--accent-brand)] transition-[width] duration-150"
                          style={{
                            width: `${Math.min(100, Math.round((val / maxVal) * 100))}%`,
                          }}
                        />
                      </div>
                      <RulerSlider
                        id={`weight-${item.key}`}
                        label={`${item.title} weight`}
                        min={0}
                        max={maxVal}
                        step={stepVal}
                        majorEvery={majorVal}
                        value={val}
                        onChange={(next) => {
                          setDraft((prev) =>
                            prev
                              ? {
                                  ...prev,
                                  weights: {
                                    ...prev.weights,
                                    [item.key]: next,
                                  },
                                }
                              : prev,
                          );
                        }}
                      />
                    </div>
                  );
                })}
              </div>
            </section>
          )}
          </motion.div>

          <StickyDirtyBar
            docked
            isDirty={isDirty}
            isSaving={saveMutation.isPending}
            message={
              validationError
                ? "Fix validation errors before saving settings"
                : "Unsaved timetable policy edits"
            }
            saveLabel="Save Settings"
            onDiscard={() => setDiscardDialogOpen(true)}
            onSave={() => void handleSave()}
          />

          <ConfirmDialog
            open={discardDialogOpen}
            onOpenChange={setDiscardDialogOpen}
            title="Discard timetable settings changes?"
            description="All modified period clocks, blocked slots, and weight adjustments will revert to the last saved snapshot."
            confirmLabel="Discard Changes"
            tone="destructive"
            onConfirm={handleDiscard}
          />

          <ConfirmDialog
            open={publishedAtOldTimes !== null}
            onOpenChange={(open) => {
              if (!open) setPublishedAtOldTimes(null);
            }}
            title={`Move ${publishedAtOldTimes ?? 0} published classes to the new times?`}
            description="These classes are in the published routine. Students and teachers see the new times as soon as you save. Every class stays in the same slot and room."
            confirmLabel="Save and Move Classes"
            isPending={saveMutation.isPending}
            onConfirm={() => {
              if (draft) saveMutation.mutate({ next: draft, moveClasses: true });
            }}
          />
        </>
      )}
    </div>
  );
}
