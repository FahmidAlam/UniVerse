import { ArrowRight, ArrowsLeftRight, Plus, X } from "@phosphor-icons/react";
import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { AnimatedTabs } from "@/components/ui/AnimatedTabs";
import { ChartContainer } from "@/components/ui/ChartContainer";
import { MagicCard } from "@/components/ui/MagicCard";
import { RollingNumber } from "@/components/ui/RollingNumber";
import type { AdminDashboardCounts } from "@/features/admin/services/adminDashboardService";
import {
  buildDailyComparisonSeries,
  type ComparisonEntityKind,
} from "@/features/admin/services/dashboardMetrics";

const SERIES_COLORS = [
  "var(--chart-1)",
  "var(--chart-2)",
  "var(--chart-3)",
  "var(--chart-4)",
] as const;

export interface ScheduleComparisonCardProps {
  data: AdminDashboardCounts;
}

export function ScheduleComparisonCard({ data }: ScheduleComparisonCardProps) {
  const [mode, setMode] = useState<ComparisonEntityKind>("teacher");
  const [selectedByMode, setSelectedByMode] = useState<
    Record<ComparisonEntityKind, string[]>
  >({
    teacher: [],
    section: [],
    room: [],
  });
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerQuery, setPickerQuery] = useState("");

  const teachers = data.teacherWeeklyLoad?.teachers ?? [];
  const byBatch = data.batchSectionBreakdown?.byBatch ?? {};
  const rooms = data.fullRoomLoad ?? [];

  const availableOptions = useMemo(() => {
    if (mode === "teacher") {
      return teachers.map((t) => ({
        id: t.code,
        label: t.fullName ? `${t.code} · ${t.fullName}` : t.code,
        shortLabel: t.code,
        count: t.totalClasses,
      }));
    }
    if (mode === "section") {
      return Object.values(byBatch)
        .flat()
        .sort((a, b) => b.count - a.count)
        .map((s) => ({
          id: s.key,
          label: `Batch ${s.batch} · ${s.section}`,
          shortLabel: `${s.batch}-${s.section}`,
          count: s.count,
        }));
    }
    return rooms
      .filter((r) => !r.isUnscheduled)
      .map((r) => ({
        id: r.room,
        label: `Room ${r.room}`,
        shortLabel: r.room,
        count: r.classes,
      }));
  }, [byBatch, mode, rooms, teachers]);

  // Dynamically pre-select top 2 (or 3) highest-load entities when mode has no valid selection
  const activeSelectedIds = useMemo(() => {
    const validSet = new Set(availableOptions.map((o) => o.id));
    const current = selectedByMode[mode].filter((id) => validSet.has(id));
    if (current.length >= 2) return current.slice(0, 4);
    if (availableOptions.length < 2) return availableOptions.map((o) => o.id);
    const defaultCount = Math.min(3, availableOptions.length);
    return availableOptions.slice(0, defaultCount).map((o) => o.id);
  }, [availableOptions, mode, selectedByMode]);

  useEffect(() => {
    setPickerOpen(false);
    setPickerQuery("");
  }, [mode]);

  const { chartData, summaries } = useMemo(
    () =>
      buildDailyComparisonSeries(mode, activeSelectedIds, {
        teachers,
        byBatch,
        rooms,
      }),
    [activeSelectedIds, byBatch, mode, rooms, teachers],
  );

  const filteredAddOptions = useMemo(() => {
    const q = pickerQuery.trim().toLowerCase();
    const selectedSet = new Set(activeSelectedIds);
    return availableOptions.filter(
      (o) => !selectedSet.has(o.id) && (!q || o.label.toLowerCase().includes(q)),
    );
  }, [activeSelectedIds, availableOptions, pickerQuery]);

  const handleRemove = (id: string) => {
    if (activeSelectedIds.length <= 2) return;
    setSelectedByMode((prev) => ({
      ...prev,
      [mode]: activeSelectedIds.filter((item) => item !== id),
    }));
  };

  const handleAdd = (id: string) => {
    if (activeSelectedIds.length >= 4) return;
    setSelectedByMode((prev) => ({
      ...prev,
      [mode]: [...activeSelectedIds, id],
    }));
    setPickerOpen(false);
    setPickerQuery("");
  };

  const handleResetTop = () => {
    const defaultCount = Math.min(3, availableOptions.length);
    setSelectedByMode((prev) => ({
      ...prev,
      [mode]: availableOptions.slice(0, defaultCount).map((o) => o.id),
    }));
  };

  return (
    <section
      aria-labelledby="schedule-comparison-heading"
      data-testid="schedule-comparison-card"
    >
      <MagicCard
        intensity="subtle"
        className="observatory-sheen flex flex-col gap-4 p-5"
      >
        {/* Header + Mode Switcher */}
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--border-subtle)] pb-3.5">
          <div className="min-w-0">
            <h2
              id="schedule-comparison-heading"
              className="text-[15.5px] font-semibold tracking-[-0.015em] text-[var(--ink-primary)]"
            >
              Side-by-Side Schedule Comparison
            </h2>
            <p className="mt-0.5 text-[12px] text-[var(--ink-secondary)]">
              Compare Sun–Sat daily load across 2 to 4 {mode}s directly from active routine entries.
            </p>
          </div>

          <AnimatedTabs
            ariaLabel="Comparison entity mode"
            idPrefix="dashboard-comparison"
            variant="segment"
            value={mode}
            onValueChange={setMode}
            tabs={[
              { value: "teacher", label: "Compare Teachers", panelId: "comparison-panel" },
              { value: "section", label: "Compare Sections", panelId: "comparison-panel" },
              { value: "room", label: "Compare Rooms", panelId: "comparison-panel" },
            ]}
          />
        </div>

        <div id="comparison-panel" role="tabpanel" className="space-y-4">
          {availableOptions.length < 2 ? (
            <div className="flex h-[200px] flex-col items-center justify-center gap-2 rounded-[var(--r-control)] border border-dashed border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 text-center">
              <p className="text-[13px] text-[var(--ink-muted)]">
                At least 2 active {mode}s are required for side-by-side comparison.
              </p>
            </div>
          ) : (
            <>
              {/* Entity Picker Chips + Add Combobox */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  {summaries.map((item, idx) => {
                    const color = SERIES_COLORS[idx % SERIES_COLORS.length]!;
                    return (
                      <span
                        key={item.id}
                        data-testid={`compare-chip-${item.id}`}
                        className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border-default)] bg-[var(--bg-surface)] py-1 pl-2.5 pr-2 text-[12px] font-medium text-[var(--ink-primary)]"
                      >
                        <span
                          aria-hidden="true"
                          className="h-2.5 w-2.5 rounded-full"
                          style={{ backgroundColor: color }}
                        />
                        <span className="font-mono-tabular">{item.label}</span>
                        {summaries.length > 2 && (
                          <button
                            type="button"
                            onClick={() => handleRemove(item.id)}
                            aria-label={`Remove ${item.label} from comparison`}
                            className="ml-0.5 rounded-full p-0.5 text-[var(--ink-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--ink-primary)]"
                          >
                            <X size={11} aria-hidden="true" />
                          </button>
                        )}
                      </span>
                    );
                  })}

                  {summaries.length < 4 && filteredAddOptions.length > 0 && (
                    <div className="relative">
                      <button
                        type="button"
                        data-testid="add-compare-entity-btn"
                        onClick={() => setPickerOpen((v) => !v)}
                        className="inline-flex h-[28px] cursor-pointer items-center gap-1 rounded-full border border-dashed border-[var(--border-control)] bg-[var(--bg-surface)] px-2.5 text-[11.5px] font-medium text-[var(--accent-brand)] hover:bg-[var(--accent-brand-soft)]"
                      >
                        <Plus size={12} aria-hidden="true" />
                        <span>Add to Compare</span>
                      </button>

                      {pickerOpen && (
                        <div className="ledger-popover absolute left-0 top-9 z-30 w-60 p-2">
                          <input
                            type="search"
                            value={pickerQuery}
                            onChange={(e) => setPickerQuery(e.target.value)}
                            placeholder={`Search ${mode}s...`}
                            aria-label={`Search ${mode}s to compare`}
                            autoFocus
                            className="mb-1.5 h-8 w-full rounded-[6px] border border-[var(--border-control)] bg-[var(--bg-surface)] px-2.5 text-[12px] text-[var(--ink-primary)] focus:border-[var(--accent-brand)] focus:outline-none"
                          />
                          <div className="max-h-44 overflow-y-auto">
                            {filteredAddOptions.slice(0, 12).map((opt) => (
                              <button
                                key={opt.id}
                                type="button"
                                onClick={() => handleAdd(opt.id)}
                                className="flex w-full items-center justify-between rounded-[6px] px-2 py-1.5 text-left text-[12px] text-[var(--ink-primary)] hover:bg-[var(--surface-hover)]"
                              >
                                <span className="truncate">{opt.label}</span>
                                <span className="font-mono-tabular ml-2 text-[11px] text-[var(--ink-muted)]">
                                  {opt.count}
                                </span>
                              </button>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>

                <button
                  type="button"
                  onClick={handleResetTop}
                  className="inline-flex h-[28px] cursor-pointer items-center gap-1.5 rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 text-[11.5px] text-[var(--ink-secondary)] hover:bg-[var(--surface-hover)]"
                >
                  <ArrowsLeftRight size={12} aria-hidden="true" />
                  <span>Reset Top 3</span>
                </button>
              </div>

              {/* Grouped Daily Comparison Chart */}
              <ChartContainer height={240}>
                <BarChart
                  data={chartData}
                  accessibilityLayer
                  margin={{ top: 10, right: 10, left: -14, bottom: 4 }}
                >
                  <CartesianGrid
                    strokeDasharray="3 3"
                    vertical={false}
                    stroke="var(--border-subtle)"
                  />
                  <XAxis
                    dataKey="shortDay"
                    axisLine={{ stroke: "var(--border-subtle)" }}
                    tickLine={false}
                    tick={{
                      fontSize: 11.5,
                      fill: "var(--ink-muted)",
                      fontFamily: "var(--font-mono)",
                    }}
                  />
                  <YAxis
                    allowDecimals={false}
                    axisLine={{ stroke: "var(--border-subtle)" }}
                    tickLine={false}
                    tick={{
                      fontSize: 11.5,
                      fill: "var(--ink-muted)",
                      fontFamily: "var(--font-mono)",
                    }}
                  />
                  <Tooltip
                    cursor={{ fill: "var(--surface-hover)" }}
                    content={({ active, payload, label }) => {
                      if (!active || !payload || payload.length === 0) return null;
                      return (
                        <div className="ledger-popover space-y-1 px-3 py-2 text-[12px]">
                          <div className="font-semibold text-[var(--ink-primary)]">
                            {label}
                          </div>
                          {payload.map((entry) => (
                            <div
                              key={String(entry.dataKey)}
                              className="flex items-center justify-between gap-4"
                            >
                              <span className="font-mono-tabular text-[var(--ink-secondary)]">
                                {String(entry.name)}
                              </span>
                              <span className="font-mono-tabular font-semibold text-[var(--ink-primary)]">
                                {Number(entry.value ?? 0)}
                              </span>
                            </div>
                          ))}
                        </div>
                      );
                    }}
                  />
                  {summaries.map((item, idx) => (
                    <Bar
                      key={item.id}
                      dataKey={item.id}
                      name={item.label}
                      fill={SERIES_COLORS[idx % SERIES_COLORS.length]}
                      maxBarSize={28}
                      isAnimationActive={false}
                      radius={[0, 0, 0, 0]}
                    />
                  ))}
                </BarChart>
              </ChartContainer>

              {/* Aligned Side-by-Side Summary Strip */}
              <div
                data-testid="comparison-summary-strip"
                className="grid grid-cols-1 divide-y divide-[var(--border-subtle)] rounded-[var(--r-control)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] sm:grid-cols-2 sm:divide-x sm:divide-y-0 lg:grid-cols-4"
              >
                {summaries.map((item, idx) => {
                  const color = SERIES_COLORS[idx % SERIES_COLORS.length]!;
                  return (
                    <div key={item.id} className="flex min-w-0 flex-col justify-between gap-2 p-3.5">
                      <div>
                        <div className="flex items-center gap-2">
                          <span
                            aria-hidden="true"
                            className="h-2.5 w-2.5 shrink-0 rounded-full"
                            style={{ backgroundColor: color }}
                          />
                          <span className="font-mono-tabular text-[13px] font-semibold text-[var(--ink-primary)]">
                            {item.label}
                          </span>
                        </div>
                        {item.sublabel && (
                          <div className="mt-0.5 truncate text-[11.5px] text-[var(--ink-muted)]">
                            {item.sublabel}
                          </div>
                        )}
                      </div>

                      <div className="grid grid-cols-2 gap-y-1 text-[11.5px]">
                        <span className="text-[var(--ink-muted)]">Weekly Total</span>
                        <span className="font-mono-tabular text-right font-semibold text-[var(--ink-primary)]">
                          <RollingNumber value={item.totalClasses} />
                        </span>
                        <span className="text-[var(--ink-muted)]">Active Days</span>
                        <span className="font-mono-tabular text-right text-[var(--ink-primary)]">
                          {item.activeDays}d
                        </span>
                        <span className="text-[var(--ink-muted)]">Peak Day</span>
                        <span className="font-mono-tabular text-right text-[var(--ink-primary)]">
                          {item.peakDay} ({item.peakCount})
                        </span>
                        <span className="text-[var(--ink-muted)]">Theory / Lab</span>
                        <span className="font-mono-tabular text-right text-[var(--ink-primary)]">
                          {item.theoryCount} / {item.labCount}
                        </span>
                      </div>

                      <Link
                        to={item.drillTo}
                        className="group inline-flex items-center gap-1 text-[11.5px] font-medium text-[var(--accent-brand)] no-underline hover:underline"
                      >
                        <span>Inspect in 2D Grid</span>
                        <ArrowRight
                          size={11}
                          aria-hidden="true"
                          className="transition-transform duration-200 group-hover:translate-x-0.5 motion-reduce:transform-none"
                        />
                      </Link>
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </div>
      </MagicCard>
    </section>
  );
}
