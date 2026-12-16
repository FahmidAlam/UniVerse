import {
  ArrowRight,
  ArrowsClockwise,
  Info,
  WarningCircle,
} from "@phosphor-icons/react";
import { useQuery } from "@tanstack/react-query";
import { useReducedMotion } from "motion/react";
import { useMemo, type PointerEvent, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import { MagicCard } from "@/components/ui/MagicCard";
import { RollingNumber } from "@/components/ui/RollingNumber";
import {
  buildConfiguredInputRows,
  ConfiguredInputsPipeline,
} from "@/features/admin/components/ConfiguredInputsPipeline";
import { DashboardCommandHero } from "@/features/admin/components/DashboardCommandHero";
import { GovernanceLedgerCard } from "@/features/admin/components/GovernanceLedgerCard";
import { RoomCoverageRing } from "@/features/admin/components/RoomCoverageRing";
import { RuleBadge } from "@/components/ui/RuleBadge";
import { RoutineDistributionExplorer } from "@/features/admin/components/RoutineDistributionExplorer";
import { ScheduleComparisonCard } from "@/features/admin/components/ScheduleComparisonCard";
import { ThresholdMeter } from "@/features/admin/components/ThresholdMeter";
import {
  fetchAdminDashboardCounts,
  type AdminDashboardCounts,
} from "@/features/admin/services/adminDashboardService";
import { deriveSchedulingHealth } from "@/features/admin/services/dashboardMetrics";
import { useAuth } from "@/features/auth/AuthProvider";
import { probeLiveSchedulingCapabilities } from "@/features/scheduling/services/schedulingCapabilities";
import type { SchedulingGateState } from "@/features/scheduling/types";
import { EngineHealthBadge } from "@/shared/components/EngineHealthBadge";
import { isCoarsePointer } from "@/shared/lib/touch";

export interface AdminDashboardViewProps {
  data?: AdminDashboardCounts;
  liveGates?: SchedulingGateState | null;
  engineBadge?: ReactNode;
  isLoading: boolean;
  isFetching: boolean;
  isError: boolean;
  errorMessage?: string;
  onRefresh: () => void;
}

export function AdminDashboardView({
  data,
  liveGates,
  engineBadge,
  isLoading,
  isFetching,
  isError,
  errorMessage,
  onRefresh,
}: AdminDashboardViewProps) {
  const prefersReducedMotion = useReducedMotion() ?? false;
  const configuredRows = useMemo(
    () => (data ? buildConfiguredInputRows(data) : []),
    [data],
  );
  const presentCategoriesCount = configuredRows.filter((r) => r.ready).length;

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

  if (isLoading) {
    return (
      <div className="flex flex-col gap-5" aria-label="Loading command center">
        <div className="h-[224px] animate-pulse rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)]" />
        <div className="grid grid-cols-1 gap-5 min-[1120px]:grid-cols-12">
          <div className="flex flex-col gap-5 min-[1120px]:col-span-7">
            <div className="h-[430px] animate-pulse rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)]" />
            <div className="h-[290px] animate-pulse rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)]" />
          </div>
          <div className="flex flex-col gap-5 min-[1120px]:col-span-5">
            <div className="h-[300px] animate-pulse rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)]" />
            <div className="h-[360px] animate-pulse rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)]" />
          </div>
        </div>
      </div>
    );
  }

  if (isError || !data) {
    return (
      <div
        role="alert"
        data-tone="conflict"
        className="state-tone-surface ledger-card flex flex-col items-start gap-3 border-[var(--sem-conflict-border)] bg-[var(--sem-conflict-bg)] p-5 text-[var(--sem-conflict-ink)]"
        style={{ borderColor: "var(--tone-rim)" }}
      >
        <div className="flex items-center gap-2 text-[16px] font-semibold">
          <WarningCircle size={20} aria-hidden="true" />
          <span>Unable to load departmental telemetry summary</span>
        </div>
        <p className="text-[13.5px]">
          {errorMessage ??
            "Could not reach the backend data service. Check your connection or session permissions and try again."}
        </p>
        <button
          type="button"
          onClick={onRefresh}
          className="btn-secondary group !h-[36px]"
        >
          <ArrowsClockwise
            size={15}
            aria-hidden="true"
            className="icon-action-settings"
          />
          <span>Retry Refresh</span>
        </button>
      </div>
    );
  }

  const hasEmptyEligibility = data.timetableCourseEligibility === 0;
  const missingParts: string[] = [];
  if (data.timetableRooms === 0) missingParts.push("0 room pools");
  if (data.timetableFaculty === 0) missingParts.push("0 faculty profiles");
  if (data.timetableCourseEligibility === 0) {
    missingParts.push("0 course eligibility links");
  }
  const hasMissingBaseline = missingParts.length > 0;
  const tbaCount = data.tbaRoomEntriesCount ?? 0;
  const r7Count = data.r7AdvisoryCount ?? 0;
  const hasVerifiableWarning = hasMissingBaseline || tbaCount > 0 || r7Count > 0;

  const isBrandNewWorkspace =
    data.routines === 0 &&
    data.timetableRooms === 0 &&
    data.timetableFaculty === 0;

  const distinctNonTbaRooms = data.distinctNonTbaRooms ?? 0;
  const activeRoomsCount = data.activeRoomsCount ?? data.timetableRooms;
  const activeRoutineEntries = data.activeRoutineEntries ?? data.routines;
  const computedCoveragePct =
    data.roomCoveragePct !== undefined
      ? data.roomCoveragePct
      : activeRoomsCount > 0
        ? Math.min(100, Math.round((distinctNonTbaRooms / activeRoomsCount) * 100))
        : null;
  const schedulingHealth =
    data.schedulingHealth ??
    deriveSchedulingHealth({
      fallbackCounts: {
        activeEntriesCount: activeRoutineEntries,
        distinctNonTbaRooms,
        activeRoomsCount,
        tbaRoomEntriesCount: tbaCount,
        roomCoveragePct: computedCoveragePct,
      },
      r7AdvisoryCount: r7Count,
      timetableFacultyCount: data.timetableFaculty,
      timetableCourseEligibilityCount: data.timetableCourseEligibility,
    });

  return (
    <div className="flex flex-col gap-5">
      {/* Honest Dev Preview Notice */}
      {data.source === "dev-preview" && (
        <div
          role="status"
          data-testid="dev-preview-banner"
          className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--r-card)] border border-[var(--accent-brand-border)] bg-[var(--accent-brand-soft)] px-4 py-2.5 text-[12.5px] text-[var(--accent-brand)]"
        >
          <div className="flex items-center gap-2 font-medium">
            <Info size={16} className="shrink-0" aria-hidden="true" />
            <span>
              Illustrative preview — disconnected from live Supabase &amp;
              FastAPI backends.
            </span>
          </div>
          <span className="font-mono-tabular text-[11px]">
            Zero database writes
          </span>
        </div>
      )}

      {/* Command Overview Hero */}
      <DashboardCommandHero
        data={data}
        hasWarning={hasVerifiableWarning}
        hasError={isError}
        isFetching={isFetching}
        engineBadge={engineBadge}
        onRefresh={onRefresh}
      />

      {/* Conditional Operational Warning Strips (Strictly Verifiable Facts) */}
      {hasMissingBaseline && (
        <div
          role="alert"
          data-testid="empty-eligibility-warning"
          data-tone="conflict"
          className="state-tone-surface flex flex-wrap items-center justify-between gap-3 rounded-[var(--r-card)] border border-[var(--border-subtle)] border-l-[3px] border-l-[var(--sem-conflict-bar)] bg-[var(--sem-conflict-bg)] px-4 py-3 text-[var(--sem-conflict-ink)]"
        >
          <div className="flex items-start gap-2.5 text-[13px]">
            <WarningCircle
              size={18}
              className="mt-0.5 shrink-0"
              aria-hidden="true"
            />
            <div>
              <strong className="font-semibold">
                {hasEmptyEligibility
                  ? "0 configured eligibility records — routine generation requires baseline setup"
                  : "Departmental configuration incomplete"}
              </strong>
              <p className="mt-0.5 text-[12.5px]">
                Missing baseline setup: {missingParts.join(", ")}. Complete all
                three baseline stages before publishing a new semester schedule.
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {hasEmptyEligibility && (
              <Link
                to="/admin/timetable/course-eligibility"
                className="btn-secondary group !h-[34px] !px-3 !text-[12px] no-underline"
              >
                <span>Configure Eligibility</span>
                <ArrowRight
                  size={13}
                  aria-hidden="true"
                  className="transition-transform duration-200 group-hover:translate-x-0.5 motion-reduce:transform-none"
                />
              </Link>
            )}
            <Link
              to="/admin/timetable/rooms"
              className="btn-secondary !h-[34px] !px-3 !text-[12px] no-underline"
            >
              <span>Inspect Baseline</span>
            </Link>
          </div>
        </div>
      )}

      {tbaCount > 0 && (
        <div
          role="status"
          data-testid="dashboard-tba-warning"
          data-tone="warning"
          className="state-tone-surface flex flex-wrap items-center justify-between gap-3 rounded-[var(--r-card)] border border-[var(--border-subtle)] border-l-[3px] border-l-[var(--sem-joint-bar)] bg-[var(--bg-elevated)] px-4 py-2.5 text-[12.5px] text-[var(--ink-secondary)]"
        >
          <div className="flex items-center gap-2">
            <WarningCircle
              size={16}
              className="shrink-0 text-[var(--sem-joint-bar)]"
              aria-hidden="true"
            />
            <span>
              <strong className="font-semibold text-[var(--ink-primary)]">
                {tbaCount} active routine{" "}
                {tbaCount === 1 ? "entry has" : "entries have"} an unassigned
                (TBA) room
              </strong>{" "}
              — review room allocations in the 2D matrix.
            </span>
          </div>
          <Link
            to="/admin/timetable/grid"
            className="btn-secondary group !h-[30px] !px-2.5 !text-[12px] no-underline"
          >
            <span>Inspect TBA Slots</span>
            <ArrowRight
              size={13}
              aria-hidden="true"
              className="transition-transform duration-200 group-hover:translate-x-0.5 motion-reduce:transform-none"
            />
          </Link>
        </div>
      )}

      {r7Count > 0 && (
        <div
          role="status"
          data-testid="dashboard-r7-advisory-link"
          data-tone="warning"
          className="state-tone-surface flex flex-wrap items-center justify-between gap-3 rounded-[var(--r-card)] border border-[var(--border-subtle)] border-l-[3px] border-l-[var(--sem-joint-bar)] bg-[var(--bg-elevated)] px-4 py-2.5 text-[12.5px] text-[var(--ink-secondary)]"
        >
          <div className="flex items-center gap-2">
            <WarningCircle
              size={16}
              className="shrink-0 text-[var(--sem-joint-bar)]"
              aria-hidden="true"
            />
            <span>
              <strong className="font-semibold text-[var(--ink-primary)]">
                {r7Count} active faculty{" "}
                {r7Count === 1 ? "member has" : "members have"} an off-day
                advisory
              </strong>{" "}
              (3 off-days without authorization, or more than 3).
            </span>
            <RuleBadge rule="FAC-04" />
          </div>
          <Link
            to="/admin/timetable/faculty?filter=r7"
            className="btn-secondary group !h-[30px] !px-2.5 !text-[12px] no-underline"
          >
            <span>Inspect Faculty</span>
            <ArrowRight
              size={13}
              aria-hidden="true"
              className="transition-transform duration-200 group-hover:translate-x-0.5 motion-reduce:transform-none"
            />
          </Link>
        </div>
      )}

      {/* First-Use Empty State Guidance */}
      {isBrandNewWorkspace && (
        <div className="ledger-card flex flex-wrap items-center justify-between gap-4 p-5">
          <div>
            <h2 className="text-[16px] font-semibold text-[var(--ink-primary)]">
              Prepare your semester configuration
            </h2>
            <p className="mt-1 text-[13px] text-[var(--ink-secondary)]">
              Seed campus rooms and faculty off-day policies first, then review
              course eligibility prior to running schedule generation.
            </p>
          </div>
          <Link
            to="/admin/timetable/rooms"
            className="btn-primary no-underline"
          >
            Configure Room Pools
          </Link>
        </div>
      )}

      {/* 12-Column Primary Workspace (7 / 5 split >= 1120px) */}
      <div className="grid grid-cols-1 items-start gap-5 min-[1120px]:grid-cols-12">
        {/* Left Primary Column (7 cols) */}
        <div className="flex min-w-0 flex-col gap-5 min-[1120px]:col-span-7">
          <RoutineDistributionExplorer data={data} />
          <ConfiguredInputsPipeline data={data} liveGates={liveGates} />
        </div>

        {/* Right Secondary Column (5 cols) */}
        <div className="flex min-w-0 flex-col gap-5 min-[1120px]:col-span-5">
          {/* Scheduling Health Visual Panel */}
          <section aria-labelledby="schedule-coverage-heading">
            <MagicCard
              intensity="subtle"
              onPointerMove={handleSheenPointerMove}
              className="observatory-sheen space-y-5 p-5"
            >
              <h2 id="schedule-coverage-heading" className="sr-only">
                Scheduling Health &amp; Baseline Thresholds
              </h2>

              <RoomCoverageRing
                distinctNonTbaRooms={distinctNonTbaRooms}
                roomsCount={activeRoomsCount}
                coveragePct={computedCoveragePct}
                schedulingHealth={schedulingHealth}
              />

              <div className="space-y-4 border-t border-[var(--border-subtle)] pt-4">
                <ThresholdMeter
                  label="Configured Baseline Categories"
                  value={presentCategoriesCount}
                  max={4}
                  valueText={`${presentCategoriesCount} / 4`}
                  valueDisplay={
                    <>
                      <RollingNumber value={presentCategoriesCount} /> / 4
                    </>
                  }
                  tone={presentCategoriesCount === 4 ? "lab" : "brand"}
                  helperText="Presence across rooms, faculty, eligibility & active routine"
                />

                <ThresholdMeter
                  label="Unassigned (TBA) Room Entries"
                  value={
                    activeRoutineEntries > 0
                      ? Math.max(0, activeRoutineEntries - tbaCount)
                      : 0
                  }
                  max={Math.max(1, activeRoutineEntries)}
                  valueText={
                    activeRoutineEntries === 0
                      ? "—"
                      : tbaCount === 0
                        ? "0 TBA entries"
                        : `${tbaCount} TBA entries`
                  }
                  valueDisplay={
                    activeRoutineEntries === 0 ? (
                      "—"
                    ) : (
                      <>
                        <RollingNumber value={tbaCount} />{" "}
                        {tbaCount === 1 ? "TBA entry" : "TBA entries"}
                      </>
                    )
                  }
                  tone={
                    activeRoutineEntries === 0
                      ? "neutral"
                      : tbaCount > 0
                        ? "warning"
                        : "lab"
                  }
                  helperText={
                    activeRoutineEntries === 0
                      ? "Shown once an active routine is published"
                      : tbaCount > 0
                        ? "Active rows missing a concrete room assignment"
                        : "All active routine entries have a concrete room"
                  }
                  action={
                    tbaCount > 0 ? (
                      <Link
                        to="/admin/timetable/grid"
                        className="font-medium text-[var(--accent-brand)] no-underline hover:underline"
                      >
                        Inspect
                      </Link>
                    ) : undefined
                  }
                />
              </div>
            </MagicCard>
          </section>

          <GovernanceLedgerCard data={data} liveGates={liveGates} />
        </div>
      </div>

      {/* Full-Width Side-by-Side Visual Comparison Studio */}
      <ScheduleComparisonCard data={data} />
    </div>
  );
}

export function AdminDashboardPage() {
  const { isDevPreview } = useAuth();

  const { data, isLoading, isFetching, isError, error, refetch } = useQuery({
    queryKey: ["admin-dashboard-counts", isDevPreview],
    queryFn: () => fetchAdminDashboardCounts(isDevPreview),
    retry: false,
  });

  const liveGatesQuery = useQuery({
    queryKey: ["scheduling-live-gates", isDevPreview],
    queryFn: () => probeLiveSchedulingCapabilities(isDevPreview),
    staleTime: 60_000,
    retry: false,
  });

  const handleRefresh = () => {
    void refetch().then((res) => {
      if (res.isError) {
        toast.error("Could not refresh dashboard counts", {
          description:
            res.error instanceof Error
              ? res.error.message
              : "Backend query returned an error.",
        });
      }
    });
  };

  return (
    <AdminDashboardView
      data={data}
      liveGates={liveGatesQuery.data}
      engineBadge={<EngineHealthBadge />}
      isLoading={isLoading}
      isFetching={isFetching}
      isError={isError}
      errorMessage={error instanceof Error ? error.message : undefined}
      onRefresh={handleRefresh}
    />
  );
}
