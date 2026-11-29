import { ArrowRight } from "@phosphor-icons/react";
import { useReducedMotion } from "motion/react";
import { useEffect, useMemo, useState, type PointerEvent } from "react";
import { Link } from "react-router-dom";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ReferenceLine,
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
  capBatchLoadSeries,
  computeWeeklyDayMean,
} from "@/features/admin/services/dashboardMetrics";
import { cn } from "@/lib/utils";
import { isCoarsePointer } from "@/shared/lib/touch";

type ExplorerLens = "day" | "batch" | "room";

interface ChartDatum {
  key: string;
  label: string;
  fullLabel: string;
  count: number;
  drillTo?: string;
}

function ExplorerTooltip({
  active,
  payload,
  onDatumInspect,
}: {
  active?: boolean;
  payload?: ReadonlyArray<{ payload?: ChartDatum }>;
  onDatumInspect: (datum: ChartDatum | null) => void;
}) {
  const datum = active && payload?.[0]?.payload ? payload[0].payload : null;

  useEffect(() => {
    onDatumInspect(datum);
  }, [datum, onDatumInspect]);

  if (!datum) return null;

  return (
    <div className="ledger-popover px-3 py-2 text-[12px]">
      <div className="font-semibold text-[var(--ink-primary)]">
        {datum.fullLabel}
      </div>
      <div className="font-mono-tabular mt-0.5 text-[var(--accent-brand)]">
        {datum.count} {datum.count === 1 ? "active entry" : "active entries"}
      </div>
    </div>
  );
}

export interface RoutineDistributionExplorerProps {
  data: AdminDashboardCounts;
}

/**
 * Active Routine Distribution Explorer switching between strictly descriptive
 * By Day | By Batch | By Room charts with Recharts v3 accessibilityLayer={true}
 * and an aria-live="polite" keyboard/pointer inspection readout strip.
 */
export function RoutineDistributionExplorer({
  data,
}: RoutineDistributionExplorerProps) {
  const prefersReducedMotion = useReducedMotion() ?? false;
  const [lens, setLens] = useState<ExplorerLens>("day");
  const [hoveredIndex, setHoveredIndex] = useState<number | null>(null);
  const [scrubIndex, setScrubIndex] = useState<number | null>(null);
  const [inspectedDatum, setInspectedDatum] = useState<ChartDatum | null>(null);

  const handleSheenPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (prefersReducedMotion || isCoarsePointer() || event.pointerType !== "mouse") {
      return;
    }
    const rect = event.currentTarget.getBoundingClientRect();
    event.currentTarget.style.setProperty(
      "--mx",
      `${Math.round(event.clientX - rect.left)}px`,
    );
    event.currentTarget.style.setProperty(
      "--my",
      `${Math.round(event.clientY - rect.top)}px`,
    );
  };

  const daySeries = useMemo<ChartDatum[]>(() => {
    const raw = data.dailySlotLoadSummary ?? [];
    return raw.map((d) => ({
      key: d.day,
      label: d.shortDay,
      fullLabel: d.day,
      count: d.slots,
      drillTo: `/admin/timetable/grid?from=dashboard&day=${encodeURIComponent(d.day)}`,
    }));
  }, [data.dailySlotLoadSummary]);

  const batchSeries = useMemo<ChartDatum[]>(() => {
    const capped = capBatchLoadSeries(data.batchLoadSummary, 10);
    return capped.map((b) => ({
      key: b.batch,
      label: b.batch,
      fullLabel: b.batch,
      count: b.slots,
      drillTo:
        b.batch === "Other"
          ? "/admin/timetable/grid?from=dashboard"
          : `/admin/timetable/grid?from=dashboard&lens=section&search=${encodeURIComponent(b.batch)}`,
    }));
  }, [data.batchLoadSummary]);

  const roomSeries = useMemo<ChartDatum[]>(() => {
    const raw = data.roomLoadSummary ?? [];
    return raw.map((r) => ({
      key: r.room,
      label: r.room,
      fullLabel: `Room ${r.room}`,
      count: r.classes,
      drillTo: `/admin/timetable/grid?from=dashboard&lens=room&entity=${encodeURIComponent(r.room)}`,
    }));
  }, [data.roomLoadSummary]);

  const activeSeries =
    lens === "day" ? daySeries : lens === "batch" ? batchSeries : roomSeries;

  const totalCount = useMemo(
    () => activeSeries.reduce((sum, item) => sum + item.count, 0),
    [activeSeries],
  );

  const weeklyMean = useMemo(
    () => computeWeeklyDayMean(data.dailySlotLoadSummary ?? []),
    [data.dailySlotLoadSummary],
  );

  useEffect(() => {
    setHoveredIndex(null);
    setScrubIndex(null);
    setInspectedDatum(null);
  }, [lens]);

  const title =
    lens === "day"
      ? "Daily Schedule Distribution"
      : lens === "batch"
        ? "Scheduled Entries by Batch"
        : "Scheduled Classes by Room";

  const subtitle =
    lens === "day"
      ? `Active Sun–Sat class distribution${weeklyMean > 0 ? ` · Weekly mean ${weeklyMean} entries/day · Friday P4 Jummah protected` : ""}`
      : lens === "batch"
        ? "Descriptive weekly entry volume across cohorts (meeting count only)"
        : "Top scheduled non-TBA rooms ranked by raw class count (not hourly capacity)";

  const chartTestId =
    lens === "day"
      ? "dashboard-daily-load-chart"
      : lens === "batch"
        ? "dashboard-batch-load-chart"
        : "dashboard-room-load-chart";

  const barFillToken =
    lens === "day"
      ? "var(--chart-2)"
      : lens === "batch"
        ? "var(--chart-1)"
        : "var(--chart-3)";

  const clampedScrubIndex =
    scrubIndex !== null && scrubIndex >= 0 && scrubIndex < activeSeries.length
      ? scrubIndex
      : null;
  const activeIndex = hoveredIndex ?? clampedScrubIndex;
  const readoutDatum =
    inspectedDatum ??
    (clampedScrubIndex !== null ? activeSeries[clampedScrubIndex] : null) ??
    activeSeries[0] ??
    null;
  const readoutShare =
    readoutDatum && totalCount > 0
      ? Math.round((readoutDatum.count / totalCount) * 100)
      : 0;
  const selectedHighlightIndex =
    activeIndex !== null
      ? activeIndex
      : readoutDatum
        ? activeSeries.findIndex((item) => item.key === readoutDatum.key)
        : 0;

  return (
    <section
      aria-labelledby="distribution-explorer-heading"
      data-testid={chartTestId}
    >
      <MagicCard
        intensity="subtle"
        onPointerMove={handleSheenPointerMove}
        className="observatory-sheen flex flex-col gap-4 p-5"
      >
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--border-subtle)] pb-3.5">
        <div className="min-w-0">
          <h2
            id="distribution-explorer-heading"
            className="text-[15.5px] font-semibold tracking-[-0.015em] text-[var(--ink-primary)]"
          >
            {title}
          </h2>
          <p className="mt-0.5 text-[12px] text-[var(--ink-secondary)]">
            {subtitle}
          </p>
        </div>

        <AnimatedTabs
          ariaLabel="Distribution breakdown view"
          idPrefix="dashboard-distribution"
          variant="segment"
          value={lens}
          onValueChange={setLens}
          tabs={[
            { value: "day", label: "By Day", panelId: "distribution-panel" },
            { value: "batch", label: "By Batch", panelId: "distribution-panel" },
            { value: "room", label: "By Room", panelId: "distribution-panel" },
          ]}
        />
      </div>

      <div id="distribution-panel" role="tabpanel">
        {activeSeries.length === 0 ? (
          <div className="flex h-[240px] flex-col items-center justify-center gap-2 rounded-[var(--r-control)] border border-dashed border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 text-center">
            <p className="text-[13px] text-[var(--ink-muted)]">
              {lens === "room"
                ? "No non-TBA room assignments found in the active routine."
                : "No active routine entries published yet."}
            </p>
            <Link
              to="/admin/routine?tab=generate"
              className="text-[12.5px] font-medium text-[var(--accent-brand)] no-underline hover:underline"
            >
              Open Routine Generation
            </Link>
          </div>
        ) : (
          <ChartContainer height={240}>
            <BarChart
              data={activeSeries}
              accessibilityLayer
              margin={{ top: 10, right: 10, left: -14, bottom: 4 }}
              onMouseLeave={() => {
                setHoveredIndex(null);
                setInspectedDatum(null);
              }}
            >
              <CartesianGrid
                strokeDasharray="3 3"
                vertical={false}
                stroke="var(--border-subtle)"
              />
              <XAxis
                dataKey="label"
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
              {lens === "day" && weeklyMean > 0 && (
                <ReferenceLine
                  y={weeklyMean}
                  stroke="var(--ink-muted)"
                  strokeDasharray="4 4"
                  strokeOpacity={0.75}
                />
              )}
              <Tooltip
                cursor={{ fill: "var(--surface-hover)" }}
                content={<ExplorerTooltip onDatumInspect={setInspectedDatum} />}
              />
              <Bar
                dataKey="count"
                isAnimationActive={false}
                radius={[0, 0, 0, 0]}
                onMouseEnter={(_, idx) => setHoveredIndex(idx)}
                onMouseLeave={() => setHoveredIndex(null)}
              >
                {activeSeries.map((entry, idx) => (
                  <Cell
                    key={entry.key}
                    fill={barFillToken}
                    fillOpacity={
                      activeIndex === null || activeIndex === idx ? 1 : 0.35
                    }
                  />
                ))}
              </Bar>
            </BarChart>
          </ChartContainer>
        )}
      </div>

      {/* Synchronized Datum Quick-Scrub Rail & Pill Selector */}
      {activeSeries.length > 0 && (
        <div
          data-testid="distribution-scrub-rail"
          className="flex flex-wrap items-center justify-between gap-2.5 rounded-[var(--r-control)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2"
        >
          <div className="flex flex-wrap items-center gap-1">
            {activeSeries.map((entry, idx) => {
              const isSelected = selectedHighlightIndex === idx;
              return (
                <button
                  key={entry.key}
                  type="button"
                  aria-pressed={isSelected}
                  onClick={() => {
                    setHoveredIndex(null);
                    setInspectedDatum(null);
                    setScrubIndex(idx);
                  }}
                  className={cn(
                    "font-mono-tabular h-[26px] cursor-pointer rounded-[6px] border px-2 text-[11px] transition-colors whitespace-nowrap",
                    isSelected
                      ? "border-[var(--accent-brand)] bg-[var(--accent-brand-soft)] font-semibold text-[var(--accent-brand)]"
                      : "border-transparent bg-transparent text-[var(--ink-secondary)] hover:border-[var(--border-subtle)] hover:bg-[var(--surface-hover)] hover:text-[var(--ink-primary)]",
                  )}
                >
                  {entry.label}
                </button>
              );
            })}
          </div>

          <input
            type="range"
            min={0}
            max={Math.max(0, activeSeries.length - 1)}
            step={1}
            value={Math.max(0, selectedHighlightIndex)}
            disabled={activeSeries.length <= 1}
            aria-label="Scrub schedule distribution"
            aria-valuetext={
              readoutDatum
                ? `${readoutDatum.fullLabel}: ${readoutDatum.count} ${readoutDatum.count === 1 ? "entry" : "entries"}`
                : undefined
            }
            onChange={(event) => {
              const nextIdx = Number(event.target.value);
              setHoveredIndex(null);
              setInspectedDatum(null);
              setScrubIndex(Number.isFinite(nextIdx) ? nextIdx : null);
            }}
            className="distribution-scrubber w-full sm:w-44"
          />
        </div>
      )}

      {/* Live Inspection Readout Strip synced to pointer hover, scrub rail, or Recharts keyboard traversal */}
      <div
        aria-live="polite"
        data-testid="distribution-readout-strip"
        className="flex flex-wrap items-center justify-between gap-2 rounded-[var(--r-control)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3.5 py-2.5 text-[12.5px]"
      >
        {readoutDatum ? (
          <>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <span className="font-semibold text-[var(--ink-primary)]">
                {readoutDatum.fullLabel}
              </span>
              <span className="font-mono-tabular text-[var(--accent-brand)]">
                <RollingNumber value={readoutDatum.count} />{" "}
                {readoutDatum.count === 1 ? "entry" : "entries"}
              </span>
              {totalCount > 0 && (
                <span className="font-mono-tabular text-[var(--ink-muted)]">
                  <RollingNumber value={readoutShare} />% of view
                </span>
              )}
            </div>
            {readoutDatum.drillTo && (
              <Link
                to={readoutDatum.drillTo}
                className="group inline-flex items-center gap-1 text-[12px] font-medium text-[var(--accent-brand)] no-underline hover:underline"
              >
                <span>Inspect in 2D Grid</span>
                <ArrowRight
                  size={12}
                  aria-hidden="true"
                  className="transition-transform duration-200 group-hover:translate-x-0.5 motion-reduce:transform-none"
                />
              </Link>
            )}
          </>
        ) : (
          <span className="text-[var(--ink-muted)]">
            Focus, scrub, or hover any bar to inspect active entries.
          </span>
        )}
      </div>
      </MagicCard>
    </section>
  );
}
