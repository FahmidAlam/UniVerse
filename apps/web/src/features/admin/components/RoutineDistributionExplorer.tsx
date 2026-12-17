import { ArrowRight, MagnifyingGlass } from "@phosphor-icons/react";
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
import { isToBeAppointed, TO_BE_APPOINTED_LABEL } from "@/core/utils/teacherPlaceholders";
import type { AdminDashboardCounts } from "@/features/admin/services/adminDashboardService";
import {
  capBatchLoadSeries,
  computeWeeklyDayMean,
  fullWeeklyLoad,
  type RoomCategoryKind,
} from "@/features/admin/services/dashboardMetrics";
import { cn } from "@/lib/utils";
import { isCoarsePointer } from "@/shared/lib/touch";

type ExplorerLens = "day" | "batch" | "section" | "room" | "teacher";
type RoomSortMode = "load" | "alpha";
type TeacherSortMode = "load" | "days" | "alpha";

interface ChartDatum {
  key: string;
  label: string;
  fullLabel: string;
  count: number;
  theoryCount?: number;
  labCount?: number;
  /** Classes for other departments, drawn apart from ours. */
  otherCount?: number;
  /** Special classes, such as ACM. Part of `count`, drawn apart from it. */
  specialCount?: number;
  /** What is counted, singular and plural. Entries when left out. */
  unit?: readonly [string, string];
  metaText?: string;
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
        {datum.count}{" "}
        {(datum.unit ?? ["active entry", "active entries"])[datum.count === 1 ? 0 : 1]}
      </div>
      {datum.metaText && (
        <div className="mt-0.5 text-[11px] text-[var(--ink-secondary)]">
          {datum.metaText}
        </div>
      )}
    </div>
  );
}

/** A quiet hatch: it reads as "extra" beside the solid bars, with or without colour. */
function HatchPattern({ id }: { id: string }) {
  return (
    <defs>
      <pattern
        id={id}
        width="5"
        height="5"
        patternUnits="userSpaceOnUse"
        patternTransform="rotate(45)"
      >
        <rect width="5" height="5" fill="var(--bg-surface)" />
        <rect width="2.5" height="5" fill="var(--ink-muted)" />
      </pattern>
    </defs>
  );
}

/** Dots for Special classes, so they differ from the hatch without colour too. */
function DotPattern({ id }: { id: string }) {
  return (
    <defs>
      <pattern id={id} width="5" height="5" patternUnits="userSpaceOnUse">
        <rect width="5" height="5" fill="var(--bg-surface)" />
        <circle cx="2.5" cy="2.5" r="1.4" fill="var(--ink-primary)" />
      </pattern>
    </defs>
  );
}

function SpecialKey() {
  return (
    <span data-testid="special-key" className="inline-flex items-center gap-1.5">
      <svg aria-hidden="true" width="10" height="10" className="rounded-full">
        <DotPattern id="special-key-dots" />
        <rect width="10" height="10" fill="url(#special-key-dots)" />
      </svg>
      <span>Special (placed by hand)</span>
    </span>
  );
}

const withoutSpecial = (d: ChartDatum) => d.count - (d.specialCount ?? 0);
const specialNote = (n: number | undefined) => (n ? [`${n} Special`] : []);

export interface RoutineDistributionExplorerProps {
  data: AdminDashboardCounts;
}

const ROOM_CATEGORY_LABELS: Record<RoomCategoryKind, string> = {
  theory: "Theory",
  lab: "Lab",
  gallery: "Gallery",
};

/**
 * Active Routine Distribution Explorer switching between 5 strictly descriptive
 * views: By Day | By Batch | By Section | By Room (Full Roster) | By Teacher (Full Roster)
 * with Recharts v3 accessibilityLayer={true} and an aria-live="polite" readout strip.
 */
export function RoutineDistributionExplorer({
  data,
}: RoutineDistributionExplorerProps) {
  const prefersReducedMotion = useReducedMotion() ?? false;
  const [lens, setLens] = useState<ExplorerLens>("day");
  const [hoveredIndex, setHoveredIndex] = useState<number | null>(null);
  const [scrubIndex, setScrubIndex] = useState<number | null>(null);
  const [inspectedDatum, setInspectedDatum] = useState<ChartDatum | null>(null);

  const sectionBatches = data.batchSectionBreakdown?.batches ?? [];
  const [selectedBatch, setSelectedBatch] = useState<string>("");
  const activeBatch =
    selectedBatch && sectionBatches.includes(selectedBatch)
      ? selectedBatch
      : sectionBatches[0] ?? "";

  const [roomCategoryFilter, setRoomCategoryFilter] = useState<"all" | RoomCategoryKind>("all");
  const [roomSearch, setRoomSearch] = useState("");
  const [roomSort, setRoomSort] = useState<RoomSortMode>("load");
  const [includeUnscheduledRooms, setIncludeUnscheduledRooms] = useState(false);

  const [teacherSearch, setTeacherSearch] = useState("");
  const [teacherDeptFilter, setTeacherDeptFilter] = useState<string>("all");
  const [teacherSort, setTeacherSort] = useState<TeacherSortMode>("load");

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
      count: d.slots + (d.special ?? 0),
      specialCount: d.special,
      metaText: d.special ? specialNote(d.special).join() : undefined,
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

  const sectionSeries = useMemo<ChartDatum[]>(() => {
    if (!activeBatch) return [];
    const list = data.batchSectionBreakdown?.byBatch[activeBatch] ?? [];
    return list.map((s) => ({
      key: s.key,
      label: s.section,
      fullLabel: `Batch ${s.batch} · Section ${s.section}`,
      count: s.count,
      theoryCount: s.theoryCount,
      labCount: s.labCount,
      metaText: `${s.theoryCount} Theory · ${s.labCount} Lab · ${s.activeDays} active days`,
      drillTo: `/admin/timetable/grid?from=dashboard&lens=section&batch=${encodeURIComponent(s.batch)}&section=${encodeURIComponent(s.section)}`,
    }));
  }, [activeBatch, data.batchSectionBreakdown]);

  const allRooms = useMemo(() => {
    if (data.fullRoomLoad && data.fullRoomLoad.length > 0) {
      return data.fullRoomLoad;
    }
    return (data.roomLoadSummary ?? []).map((r) => ({
      room: r.room,
      classes: r.classes,
      specialClasses: 0,
      category: "theory" as RoomCategoryKind,
      activeDays: 0,
      dayCounts: {},
      isUnscheduled: false,
    }));
  }, [data.fullRoomLoad, data.roomLoadSummary]);

  const unscheduledRoomCount = useMemo(
    () => allRooms.filter((r) => r.isUnscheduled).length,
    [allRooms],
  );

  const roomCategoryCounts = useMemo(() => {
    const base = includeUnscheduledRooms
      ? allRooms
      : allRooms.filter((r) => !r.isUnscheduled);
    return {
      all: base.length,
      theory: base.filter((r) => r.category === "theory").length,
      lab: base.filter((r) => r.category === "lab").length,
      gallery: base.filter((r) => r.category === "gallery").length,
    };
  }, [allRooms, includeUnscheduledRooms]);

  const roomSeries = useMemo<ChartDatum[]>(() => {
    const q = roomSearch.trim().toLowerCase();
    const filtered = allRooms.filter((r) => {
      if (!includeUnscheduledRooms && r.isUnscheduled) return false;
      if (roomCategoryFilter !== "all" && r.category !== roomCategoryFilter) {
        return false;
      }
      if (q && !r.room.toLowerCase().includes(q)) return false;
      return true;
    });
    const sorted = [...filtered].sort((a, b) =>
      roomSort === "alpha"
        ? a.room.localeCompare(b.room)
        : b.classes - a.classes || a.room.localeCompare(b.room),
    );
    return sorted.map((r) => ({
      key: r.room,
      label: r.room,
      fullLabel: `Room ${r.room}`,
      count: r.classes,
      specialCount: r.specialClasses,
      metaText: [
        ROOM_CATEGORY_LABELS[r.category],
        r.activeDays > 0 ? `${r.activeDays} active days` : "0 scheduled",
        ...specialNote(r.specialClasses),
      ].join(" · "),
      drillTo: `/admin/timetable/grid?from=dashboard&lens=room&room=${encodeURIComponent(r.room)}`,
    }));
  }, [allRooms, includeUnscheduledRooms, roomCategoryFilter, roomSearch, roomSort]);

  const allTeachers = data.teacherWeeklyLoad?.teachers ?? [];
  const departmentMean = data.teacherWeeklyLoad?.departmentMean ?? 0;

  const showsOtherDepartments =
    lens === "teacher" && allTeachers.some((t) => (t.otherClasses ?? 0) > 0);

  const teacherDepts = useMemo(() => {
    const set = new Set<string>();
    for (const t of allTeachers) {
      if (t.dept?.trim()) set.add(t.dept.trim());
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [allTeachers]);

  const teacherSeries = useMemo<ChartDatum[]>(() => {
    const q = teacherSearch.trim().toLowerCase();
    const filtered = allTeachers.filter((t) => {
      if (teacherDeptFilter !== "all" && (t.dept ?? "") !== teacherDeptFilter) {
        return false;
      }
      if (q) {
        const hay = `${t.code} ${t.fullName ?? ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
    const sorted = [...filtered].sort((a, b) => {
      if (teacherSort === "alpha") return a.code.localeCompare(b.code);
      if (teacherSort === "days") {
        return b.activeDays - a.activeDays || fullWeeklyLoad(b) - fullWeeklyLoad(a);
      }
      return fullWeeklyLoad(b) - fullWeeklyLoad(a) || a.code.localeCompare(b.code);
    });
    return sorted.map((t) => ({
      key: t.code,
      label: t.code,
      fullLabel: isToBeAppointed(t.code)
        ? `${t.code} · ${TO_BE_APPOINTED_LABEL}`
        : t.fullName
          ? `${t.fullName} (${t.code})`
          : t.code,
      count: fullWeeklyLoad(t),
      theoryCount: t.theoryCount,
      labCount: t.labCount,
      otherCount: t.otherClasses ?? 0,
      specialCount: t.specialClasses,
      unit: ["class a week", "classes a week"] as const,
      metaText: [
        `${t.theoryCount} Theory · ${t.labCount} Lab`,
        ...(t.otherClasses
          ? [`${t.otherClasses} for other departments (${(t.otherDepartments ?? []).join(", ")})`]
          : []),
        ...specialNote(t.specialClasses),
        `${t.activeDays} active days/wk`,
      ].join(" · "),
      drillTo: `/admin/timetable/grid?from=dashboard&lens=faculty&teacher=${encodeURIComponent(t.code)}`,
    }));
  }, [allTeachers, teacherDeptFilter, teacherSearch, teacherSort]);

  const activeSeries =
    lens === "day"
      ? daySeries
      : lens === "batch"
        ? batchSeries
        : lens === "section"
          ? sectionSeries
          : lens === "room"
            ? roomSeries
            : teacherSeries;

  const showsSpecial = activeSeries.some((d) => d.specialCount);

  const unitOf = (d: ChartDatum) => (d.unit ?? ["entry", "entries"])[d.count === 1 ? 0 : 1];

  const totalCount = useMemo(
    () => activeSeries.reduce((sum, item) => sum + item.count, 0),
    [activeSeries],
  );

  const weeklyMean = useMemo(
    () => computeWeeklyDayMean(data.dailySlotLoadSummary ?? []),
    [data.dailySlotLoadSummary],
  );

  const sectionMean = useMemo(() => {
    if (sectionSeries.length === 0) return 0;
    const sum = sectionSeries.reduce((acc, s) => acc + s.count, 0);
    return Math.round((sum / sectionSeries.length) * 10) / 10;
  }, [sectionSeries]);

  useEffect(() => {
    setHoveredIndex(null);
    setScrubIndex(null);
    setInspectedDatum(null);
  }, [lens, activeBatch, roomCategoryFilter, roomSearch, roomSort, teacherSearch, teacherDeptFilter, teacherSort]);

  const title =
    lens === "day"
      ? "Daily Schedule Distribution"
      : lens === "batch"
        ? "Scheduled Entries by Batch"
        : lens === "section"
          ? "Scheduled Entries by Section"
          : lens === "room"
            ? "Scheduled Classes by Room"
            : "Weekly Teaching Load by Faculty";

  const jummahNote =
    typeof data.fridayJummahPeriod === "number"
      ? ` · Friday P${data.fridayJummahPeriod} reserved for Jummah`
      : "";

  const subtitle =
    lens === "day"
      ? `Active Sun–Sat class distribution${weeklyMean > 0 ? ` · Weekly mean ${weeklyMean} entries/day${jummahNote}` : ""}`
      : lens === "batch"
        ? "Descriptive weekly entry volume across cohorts (meeting count only)"
        : lens === "section"
          ? `Per-section Theory + Lab breakdown${activeBatch ? ` for Batch ${activeBatch}` : ""}${sectionMean > 0 ? ` · Batch mean ${sectionMean}` : ""}`
          : lens === "room"
            ? `Full-roster scheduled entries across all ${roomSeries.length} rooms (not hourly capacity)`
            : `Full-roster weekly load across ${teacherSeries.length} faculty${departmentMean > 0 ? ` · Dept mean ${departmentMean} classes/wk` : ""}`;

  const chartTestId =
    lens === "day"
      ? "dashboard-daily-load-chart"
      : lens === "batch"
        ? "dashboard-batch-load-chart"
        : lens === "section"
          ? "dashboard-section-load-chart"
          : lens === "room"
            ? "dashboard-room-load-chart"
            : "dashboard-teacher-load-chart";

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

  const isHorizontal = lens === "room" || lens === "teacher";
  const horizontalChartHeight = Math.max(
    200,
    Math.min(activeSeries.length * 32 + 24, 2400),
  );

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
              { value: "section", label: "By Section", panelId: "distribution-panel" },
              { value: "room", label: "By Room", panelId: "distribution-panel" },
              { value: "teacher", label: "By Teacher", panelId: "distribution-panel" },
            ]}
          />
        </div>

        {/* Lens-specific Dynamic Toolbars */}
        {lens === "section" && sectionBatches.length > 0 && (
          <div
            data-testid="section-batch-pills"
            className="flex max-h-[84px] flex-wrap items-center gap-1.5 overflow-y-auto"
          >
            <span className="mr-1 text-[11.5px] font-medium text-[var(--ink-muted)]">
              Batch:
            </span>
            {sectionBatches.map((b) => {
              const active = b === activeBatch;
              return (
                <button
                  key={b}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setSelectedBatch(b)}
                  className={cn(
                    "font-mono-tabular h-[26px] cursor-pointer rounded-[6px] border px-2.5 text-[11.5px] transition-colors",
                    active
                      ? "border-[var(--accent-brand)] bg-[var(--accent-brand-soft)] font-semibold text-[var(--accent-brand)]"
                      : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--ink-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--ink-primary)]",
                  )}
                >
                  {b}
                </button>
              );
            })}
          </div>
        )}

        {lens === "room" && (
          <div
            data-testid="room-filter-toolbar"
            className="flex flex-wrap items-center justify-between gap-2"
          >
            <div className="flex flex-wrap items-center gap-1">
              {(
                [
                  { key: "all", label: `All (${roomCategoryCounts.all})` },
                  ...(roomCategoryCounts.theory > 0
                    ? [{ key: "theory", label: `Theory (${roomCategoryCounts.theory})` }]
                    : []),
                  ...(roomCategoryCounts.lab > 0
                    ? [{ key: "lab", label: `Lab (${roomCategoryCounts.lab})` }]
                    : []),
                  ...(roomCategoryCounts.gallery > 0
                    ? [{ key: "gallery", label: `Gallery (${roomCategoryCounts.gallery})` }]
                    : []),
                ] as const
              ).map((item) => (
                <button
                  key={item.key}
                  type="button"
                  aria-pressed={roomCategoryFilter === item.key}
                  onClick={() =>
                    setRoomCategoryFilter(item.key as "all" | RoomCategoryKind)
                  }
                  className={cn(
                    "h-[28px] cursor-pointer rounded-[6px] border px-2.5 text-[11.5px] transition-colors",
                    roomCategoryFilter === item.key
                      ? "border-[var(--accent-brand)] bg-[var(--accent-brand-soft)] font-semibold text-[var(--accent-brand)]"
                      : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--ink-secondary)] hover:bg-[var(--surface-hover)]",
                  )}
                >
                  {item.label}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <MagnifyingGlass
                  size={13}
                  className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--ink-muted)]"
                  aria-hidden="true"
                />
                <input
                  type="search"
                  value={roomSearch}
                  onChange={(e) => setRoomSearch(e.target.value)}
                  placeholder="Filter rooms..."
                  aria-label="Filter rooms"
                  className="h-[28px] w-36 rounded-[6px] border border-[var(--border-control)] bg-[var(--bg-surface)] pl-7 pr-2 text-[11.5px] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:border-[var(--accent-brand)] focus:outline-none"
                />
              </div>
              <button
                type="button"
                onClick={() =>
                  setRoomSort((s) => (s === "load" ? "alpha" : "load"))
                }
                className="h-[28px] cursor-pointer rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 text-[11.5px] text-[var(--ink-secondary)] hover:bg-[var(--surface-hover)]"
              >
                Sort: {roomSort === "load" ? "Highest Load" : "A–Z"}
              </button>
              {unscheduledRoomCount > 0 && (
                <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11.5px] text-[var(--ink-secondary)]">
                  <input
                    type="checkbox"
                    checked={includeUnscheduledRooms}
                    onChange={(e) => setIncludeUnscheduledRooms(e.target.checked)}
                    className="accent-[var(--accent-brand)]"
                  />
                  <span>Include 0-class ({unscheduledRoomCount})</span>
                </label>
              )}
            </div>
          </div>
        )}

        {lens === "teacher" && (
          <div
            data-testid="teacher-filter-toolbar"
            className="flex flex-wrap items-center justify-between gap-2"
          >
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <MagnifyingGlass
                  size={13}
                  className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--ink-muted)]"
                  aria-hidden="true"
                />
                <input
                  type="search"
                  value={teacherSearch}
                  onChange={(e) => setTeacherSearch(e.target.value)}
                  placeholder="Filter acronym or name..."
                  aria-label="Filter teachers"
                  className="h-[28px] w-44 rounded-[6px] border border-[var(--border-control)] bg-[var(--bg-surface)] pl-7 pr-2 text-[11.5px] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:border-[var(--accent-brand)] focus:outline-none"
                />
              </div>
              {teacherDepts.length > 1 && (
                <select
                  aria-label="Filter by department"
                  value={teacherDeptFilter}
                  onChange={(e) => setTeacherDeptFilter(e.target.value)}
                  className="h-[28px] rounded-[6px] border border-[var(--border-control)] bg-[var(--bg-surface)] px-2 text-[11.5px] text-[var(--ink-primary)] focus:border-[var(--accent-brand)] focus:outline-none"
                >
                  <option value="all">All Depts</option>
                  {teacherDepts.map((d) => (
                    <option key={d} value={d}>
                      {d}
                    </option>
                  ))}
                </select>
              )}
            </div>

            <button
              type="button"
              onClick={() =>
                setTeacherSort((s) =>
                  s === "load" ? "days" : s === "days" ? "alpha" : "load",
                )
              }
              className="h-[28px] cursor-pointer rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 text-[11.5px] text-[var(--ink-secondary)] hover:bg-[var(--surface-hover)]"
            >
              Sort:{" "}
              {teacherSort === "load"
                ? "Highest Load"
                : teacherSort === "days"
                  ? "Active Days"
                  : "A–Z"}
            </button>
          </div>
        )}

        <div id="distribution-panel" role="tabpanel">
          {activeSeries.length === 0 ? (
            <div className="flex h-[240px] flex-col items-center justify-center gap-2 rounded-[var(--r-control)] border border-dashed border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 text-center">
              <p className="text-[13px] text-[var(--ink-muted)]">
                {lens === "room"
                  ? "No rooms match the current filter in the active routine."
                  : lens === "teacher"
                    ? "No faculty entries match the current filter."
                    : "No active routine entries published yet."}
              </p>
              <Link
                to="/admin/routine?tab=generate"
                className="text-[12.5px] font-medium text-[var(--accent-brand)] no-underline hover:underline"
              >
                Open Routine Generation
              </Link>
            </div>
          ) : isHorizontal ? (
            <div className="space-y-2">
              {lens === "teacher" && (
                <div className="flex flex-wrap items-center gap-3 text-[11.5px] text-[var(--ink-secondary)]">
                  <span className="inline-flex items-center gap-1.5">
                    <span
                      aria-hidden="true"
                      className="h-2.5 w-2.5 rounded-full bg-[var(--chart-1)]"
                    />
                    <span>Theory</span>
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span
                      aria-hidden="true"
                      className="h-2.5 w-2.5 rounded-full bg-[var(--chart-2)]"
                    />
                    <span>Lab</span>
                  </span>
                  {showsOtherDepartments && (
                    <span className="inline-flex items-center gap-1.5">
                      <svg aria-hidden="true" width="10" height="10" className="rounded-full">
                        <HatchPattern id="other-departments-key" />
                        <rect width="10" height="10" fill="url(#other-departments-key)" />
                      </svg>
                      <span>For other departments (outside CSE rooms)</span>
                    </span>
                  )}
                  {showsSpecial && <SpecialKey />}
                </div>
              )}
              {lens === "room" && showsSpecial && (
                <div className="text-[11.5px] text-[var(--ink-secondary)]">
                  <SpecialKey />
                </div>
              )}
              <div className="max-h-[400px] overflow-y-auto overflow-x-hidden pr-1">
                <ChartContainer height={horizontalChartHeight}>
                  <BarChart
                    data={activeSeries}
                    layout="vertical"
                    accessibilityLayer
                    margin={{ top: 8, right: 20, left: 4, bottom: 8 }}
                    onMouseLeave={() => {
                      setHoveredIndex(null);
                      setInspectedDatum(null);
                    }}
                  >
                    {showsOtherDepartments && HatchPattern({ id: "other-departments-bar" })}
                    {showsSpecial && DotPattern({ id: "special-bar" })}
                    <CartesianGrid
                      strokeDasharray="3 3"
                      horizontal={false}
                      stroke="var(--border-subtle)"
                    />
                    <XAxis
                      type="number"
                      allowDecimals={false}
                      axisLine={{ stroke: "var(--border-subtle)" }}
                      tickLine={false}
                      tick={{
                        fontSize: 11.5,
                        fill: "var(--ink-muted)",
                        fontFamily: "var(--font-mono)",
                      }}
                    />
                    <YAxis
                      type="category"
                      dataKey="label"
                      width={84}
                      tickFormatter={(v: string) =>
                        v.length > 11 ? `${v.slice(0, 10)}…` : v
                      }
                      axisLine={{ stroke: "var(--border-subtle)" }}
                      tickLine={false}
                      tick={{
                        fontSize: 11.5,
                        fill: "var(--ink-primary)",
                        fontFamily: "var(--font-mono)",
                      }}
                    />
                    {lens === "teacher" && departmentMean > 0 && (
                      <ReferenceLine
                        x={departmentMean}
                        stroke="var(--ink-muted)"
                        strokeDasharray="4 4"
                        strokeOpacity={0.85}
                      />
                    )}
                    <Tooltip
                      cursor={{ fill: "var(--surface-hover)" }}
                      content={<ExplorerTooltip onDatumInspect={setInspectedDatum} />}
                    />
                    {lens === "teacher" ? (
                      <>
                        <Bar
                          dataKey="theoryCount"
                          stackId="load"
                          name="Theory"
                          isAnimationActive={false}
                          barSize={18}
                          radius={[0, 0, 0, 0]}
                          onMouseEnter={(_, idx) => setHoveredIndex(idx)}
                          onMouseLeave={() => setHoveredIndex(null)}
                        >
                          {activeSeries.map((entry, idx) => (
                            <Cell
                              key={`${entry.key}-th`}
                              fill="var(--chart-1)"
                              fillOpacity={
                                activeIndex === null || activeIndex === idx ? 1 : 0.35
                              }
                            />
                          ))}
                        </Bar>
                        <Bar
                          dataKey="labCount"
                          stackId="load"
                          name="Lab"
                          isAnimationActive={false}
                          barSize={18}
                          radius={[0, 0, 0, 0]}
                          onMouseEnter={(_, idx) => setHoveredIndex(idx)}
                          onMouseLeave={() => setHoveredIndex(null)}
                        >
                          {activeSeries.map((entry, idx) => (
                            <Cell
                              key={`${entry.key}-lab`}
                              fill="var(--chart-2)"
                              fillOpacity={
                                activeIndex === null || activeIndex === idx ? 1 : 0.35
                              }
                            />
                          ))}
                        </Bar>
                        {showsOtherDepartments && (
                          <Bar
                            dataKey="otherCount"
                            stackId="load"
                            name="Other departments"
                            isAnimationActive={false}
                            barSize={18}
                            fill="url(#other-departments-bar)"
                            stroke="var(--bg-elevated)"
                            strokeWidth={2}
                            onMouseEnter={(_, idx) => setHoveredIndex(idx)}
                            onMouseLeave={() => setHoveredIndex(null)}
                          />
                        )}
                      </>
                    ) : (
                      <Bar
                        dataKey={withoutSpecial}
                        stackId="load"
                        isAnimationActive={false}
                        barSize={18}
                        radius={[0, 0, 0, 0]}
                        onMouseEnter={(_, idx) => setHoveredIndex(idx)}
                        onMouseLeave={() => setHoveredIndex(null)}
                      >
                        {activeSeries.map((entry, idx) => (
                          <Cell
                            key={entry.key}
                            fill="var(--chart-1)"
                            fillOpacity={
                              activeIndex === null || activeIndex === idx ? 1 : 0.35
                            }
                          />
                        ))}
                      </Bar>
                    )}
                    {showsSpecial && (
                      <Bar
                        dataKey="specialCount"
                        stackId="load"
                        name="Special"
                        isAnimationActive={false}
                        barSize={18}
                        fill="url(#special-bar)"
                        stroke="var(--bg-elevated)"
                        strokeWidth={2}
                        onMouseEnter={(_, idx) => setHoveredIndex(idx)}
                        onMouseLeave={() => setHoveredIndex(null)}
                      />
                    )}
                  </BarChart>
                </ChartContainer>
              </div>
            </div>
          ) : (
            <div className="space-y-2">
              {lens === "section" && (
                <div className="flex flex-wrap items-center gap-3 text-[11.5px] text-[var(--ink-secondary)]">
                  <span className="inline-flex items-center gap-1.5">
                    <span
                      aria-hidden="true"
                      className="h-2.5 w-2.5 rounded-full bg-[var(--chart-1)]"
                    />
                    <span>Theory</span>
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span
                      aria-hidden="true"
                      className="h-2.5 w-2.5 rounded-full bg-[var(--chart-2)]"
                    />
                    <span>Lab</span>
                  </span>
                </div>
              )}
              {lens === "day" && showsSpecial && (
                <div className="text-[11.5px] text-[var(--ink-secondary)]">
                  <SpecialKey />
                </div>
              )}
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
                  {showsSpecial && DotPattern({ id: "special-bar" })}
                  <CartesianGrid
                    strokeDasharray="3 3"
                    vertical={false}
                    stroke="var(--border-subtle)"
                  />
                  <XAxis
                    dataKey="label"
                    interval="preserveStartEnd"
                    minTickGap={12}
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
                  {lens === "section" && sectionMean > 0 && (
                    <ReferenceLine
                      y={sectionMean}
                      stroke="var(--ink-muted)"
                      strokeDasharray="4 4"
                      strokeOpacity={0.75}
                    />
                  )}
                  <Tooltip
                    cursor={{ fill: "var(--surface-hover)" }}
                    content={<ExplorerTooltip onDatumInspect={setInspectedDatum} />}
                  />
                  {lens === "section" ? (
                    <>
                      <Bar
                        dataKey="theoryCount"
                        stackId="sec"
                        name="Theory"
                        maxBarSize={44}
                        isAnimationActive={false}
                        radius={[0, 0, 0, 0]}
                        onMouseEnter={(_, idx) => setHoveredIndex(idx)}
                        onMouseLeave={() => setHoveredIndex(null)}
                      >
                        {activeSeries.map((entry, idx) => (
                          <Cell
                            key={`${entry.key}-th`}
                            fill="var(--chart-1)"
                            fillOpacity={
                              activeIndex === null || activeIndex === idx ? 1 : 0.35
                            }
                          />
                        ))}
                      </Bar>
                      <Bar
                        dataKey="labCount"
                        stackId="sec"
                        name="Lab"
                        maxBarSize={44}
                        isAnimationActive={false}
                        radius={[0, 0, 0, 0]}
                        onMouseEnter={(_, idx) => setHoveredIndex(idx)}
                        onMouseLeave={() => setHoveredIndex(null)}
                      >
                        {activeSeries.map((entry, idx) => (
                          <Cell
                            key={`${entry.key}-lab`}
                            fill="var(--chart-2)"
                            fillOpacity={
                              activeIndex === null || activeIndex === idx ? 1 : 0.35
                            }
                          />
                        ))}
                      </Bar>
                    </>
                  ) : (
                    <Bar
                      dataKey={withoutSpecial}
                      stackId="load"
                      maxBarSize={44}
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
                  )}
                  {showsSpecial && (
                    <Bar
                      dataKey="specialCount"
                      stackId="load"
                      name="Special"
                      isAnimationActive={false}
                      maxBarSize={44}
                      fill="url(#special-bar)"
                      stroke="var(--bg-elevated)"
                      strokeWidth={2}
                      onMouseEnter={(_, idx) => setHoveredIndex(idx)}
                      onMouseLeave={() => setHoveredIndex(null)}
                    />
                  )}
                </BarChart>
              </ChartContainer>
            </div>
          )}
        </div>

        {/* Synchronized Datum Quick-Scrub Rail & Pill Selector */}
        {activeSeries.length > 0 && (
          <div
            data-testid="distribution-scrub-rail"
            className="flex flex-wrap items-center justify-between gap-2.5 rounded-[var(--r-control)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2"
          >
            <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto pb-0.5">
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
                  ? `${readoutDatum.fullLabel}: ${readoutDatum.count} ${unitOf(readoutDatum)}`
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

        {/* Live Inspection Readout Strip */}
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
                  {unitOf(readoutDatum)}
                </span>
                {readoutDatum.metaText ? (
                  <span className="text-[11.5px] text-[var(--ink-secondary)]">
                    {readoutDatum.metaText}
                  </span>
                ) : (
                  totalCount > 0 && (
                    <span className="font-mono-tabular text-[var(--ink-muted)]">
                      <RollingNumber value={readoutShare} />% of view
                    </span>
                  )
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
