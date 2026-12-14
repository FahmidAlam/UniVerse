import {
  ArrowUpRight,
  ClockCounterClockwise,
  GridFour,
  ListChecks,
  LockSimple,
  Play,
  ShieldCheck,
  Table,
  UploadSimple,
} from "@phosphor-icons/react";
import { useQuery } from "@tanstack/react-query";
import { motion, useReducedMotion } from "motion/react";
import { lazy, Suspense } from "react";
import { Link, Navigate, useNavigate, useSearchParams } from "react-router-dom";
import { LedgerTableSkeleton } from "@/components/ui/AsyncStates";
import { Badge } from "@/components/ui/Badge";
import { AdminPageHeader } from "@/features/admin/components/AdminPageHeader";
import { useAuth } from "@/features/auth/AuthProvider";
import { DistributionStudioTab } from "@/features/routine/components/DistributionStudioTab";
import { GenerateRoutineTab } from "@/features/routine/components/GenerateRoutineTab";
import { ManagePublishedTab } from "@/features/routine/components/ManagePublishedTab";
import { useRoutineOperationsStore } from "@/features/routine/store/routineOperationsStore";
import { probeLiveSchedulingCapabilities } from "@/features/scheduling/services/schedulingCapabilities";
import { cn } from "@/lib/utils";
import { TOUCH_TAP_CLASS } from "@/shared/lib/touch";
import { SPRING_LAYOUT } from "@/shared/motion/tokens";

const RoutineArchiveTab = lazy(
  () => import("@/features/routine/components/RoutineArchiveTab"),
);

const UploadRoutineTab = lazy(
  () => import("@/features/routine/components/UploadRoutineTab"),
);

export type RoutineTabId =
  | "distribution"
  | "grid"
  | "manage"
  | "generate"
  | "archive"
  | "upload";

const ROUTINE_TABS: readonly {
  id: RoutineTabId;
  label: string;
  Icon: typeof GridFour;
  badge?: string;
}[] = [
  { id: "generate", label: "Generate Routine", Icon: Play },
  { id: "upload", label: "Upload Routine", Icon: UploadSimple },
  { id: "manage", label: "Manage Published", Icon: ListChecks },
  { id: "archive", label: "Archive", Icon: ClockCounterClockwise },
];

function resolveRoutineTab(raw: string | null): RoutineTabId {
  if (
    raw === "distribution" ||
    raw === "grid" ||
    raw === "manage" ||
    raw === "generate" ||
    raw === "archive" ||
    raw === "upload"
  ) {
    return raw;
  }
  return "generate";
}

export function AdminRoutinePage() {
  const { isDevPreview } = useAuth();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const activeTab = resolveRoutineTab(searchParams.get("tab"));
  const { solverPhase, setActiveSource, setGenerateInputMode } =
    useRoutineOperationsStore();
  const prefersReducedMotion = useReducedMotion() ?? false;

  const gateProbeQuery = useQuery({
    queryKey: ["scheduling-live-gates", isDevPreview],
    queryFn: () => probeLiveSchedulingCapabilities(isDevPreview),
    staleTime: 60_000,
    retry: false,
  });

  const gates = gateProbeQuery.data;
  const gatesABCLive = Boolean(
    gates?.gateA.unlocked && gates?.gateB.unlocked && gates?.gateC.unlocked,
  );
  const gatesABCDLive = Boolean(gatesABCLive && gates?.gateD.unlocked);
  const gatesABLive = Boolean(gates?.gateA.unlocked && gates?.gateB.unlocked);
  const gateAOnlyLive = Boolean(gates?.gateA.unlocked && !gates?.gateB.unlocked);
  const workbenchBadgeLabel = gatesABCDLive
    ? "Ready"
    : gatesABCLive || gatesABLive || gateAOnlyLive
      ? "Partial"
      : "Unavailable";

  const selectTab = (tab: RoutineTabId) => {
    setSearchParams({ tab }, { replace: false });
  };

  // Backward-compatible redirect: 2D Grid now lives exclusively in Routine Matrix (/admin/timetable/grid)
  if (activeTab === "grid") {
    return <Navigate to="/admin/timetable/grid" replace />;
  }

  return (
    <div className="space-y-4">
      <AdminPageHeader
        title="Routine Operations"
        subtitle="Generate semester routines, upload rendered workbooks, manage live class slots, and restore archived versions."
        noPrint
        actions={
          <Link
            to="/admin/scheduling"
            data-testid="track2-workbench-status-link"
            className="btn-secondary group !h-[36px] !text-[12.5px] no-underline"
          >
            {gatesABCDLive ? (
              <ShieldCheck size={14} className="text-[var(--sem-lab-bar)]" aria-hidden="true" />
            ) : (
              <LockSimple size={14} aria-hidden="true" />
            )}
            <span>Scheduling Workbench</span>
            <Badge
              tone={gatesABCDLive ? "lab" : gatesABLive || gateAOnlyLive ? "theory" : "joint"}
              dot={false}
              mono
              data-testid="track2-workbench-gate-badge"
            >
              <span
                className={cn(
                  "h-1.5 w-1.5 rounded-full",
                  gatesABCDLive
                    ? "bg-[var(--sem-lab-bar)]"
                    : gatesABLive || gateAOnlyLive
                      ? "bg-[var(--sem-pine-bar)]"
                      : "bg-[var(--sem-joint-bar)]",
                )}
                aria-hidden="true"
              />
              {workbenchBadgeLabel}
            </Badge>
          </Link>
        }
      >
        {/* URL-Synced Route Strip (Semantic <nav> + <Link aria-current="page">, lazy mounts active view) */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <nav
            aria-label="Routine operations"
            className="flex flex-wrap gap-1.5"
          >
            {ROUTINE_TABS.map(({ id, label, Icon, badge }) => {
              const active = activeTab === id;
              return (
                <Link
                  key={id}
                  to={`/admin/routine?tab=${id}`}
                  aria-current={active ? "page" : undefined}
                  className={cn(
                    TOUCH_TAP_CLASS,
                    "relative inline-flex h-9 items-center gap-2 rounded-[var(--r-control)] border px-3 text-[13px] whitespace-nowrap no-underline transition-colors",
                    active
                      ? "border-[var(--border-strong)] bg-[var(--bg-raised)] font-semibold text-[var(--ink-primary)]"
                      : "border-[var(--border-subtle)] bg-[var(--bg-surface)] font-medium text-[var(--ink-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--ink-primary)]",
                  )}
                >
                  {active && (
                    <motion.span
                      layoutId="routine-route-underline"
                      transition={
                        prefersReducedMotion ? { duration: 0 } : SPRING_LAYOUT
                      }
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-x-1.5 -bottom-[1px] h-[2px] rounded-full bg-[var(--accent-brand)]"
                    />
                  )}
                  <Icon
                    size={15}
                    className={active ? "text-[var(--accent-brand)]" : undefined}
                    aria-hidden="true"
                  />
                  <span>{label}</span>
                  {id === "generate" &&
                    (solverPhase === "submitting" ||
                      solverPhase === "polling") && (
                      <span
                        className="h-2 w-2 rounded-full bg-[var(--accent-brand)]"
                        aria-label="Solver running"
                      />
                    )}
                  {badge && (
                    <span className="font-mono-tabular inline-flex items-center gap-1 rounded-[var(--r-pill)] border border-[var(--border-strong)] bg-[var(--bg-surface)] px-1.5 py-[1px] text-[10px] font-medium text-[var(--ink-secondary)]">
                      <span className="h-1.5 w-1.5 rounded-full bg-[var(--sem-joint-bar)]" aria-hidden="true" />
                      {badge}
                    </span>
                  )}
                </Link>
              );
            })}
          </nav>

          <div className="flex flex-wrap items-center gap-2">
            <Link
              to="/admin/timetable/course-eligibility"
              className="btn-secondary !h-[34px] !px-3 !text-[12px] no-underline"
            >
              <Table size={14} aria-hidden="true" />
              <span>Course Matrix</span>
            </Link>
            <Link
              to="/admin/timetable/grid"
              className="btn-secondary !h-[34px] !px-3 !text-[12px] no-underline"
            >
              <GridFour size={14} aria-hidden="true" />
              <span>Routine Matrix</span>
              <ArrowUpRight size={13} aria-hidden="true" />
            </Link>
          </div>
        </div>
      </AdminPageHeader>

      {/* Lazy-Mounted Active Tab Content */}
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
        {activeTab === "distribution" && (
          <DistributionStudioTab
            onGenerateFromSheet={() => {
              setGenerateInputMode("sheet");
              selectTab("generate");
            }}
          />
        )}
        {activeTab === "manage" && <ManagePublishedTab />}
        {activeTab === "generate" && (
          <GenerateRoutineTab
            onInspectInGrid={() => {
              setActiveSource("candidate");
              navigate("/admin/timetable/grid?from=generate");
            }}
            onOpenDistributionSheet={() =>
              navigate("/admin/timetable/course-eligibility")
            }
          />
        )}
        {activeTab === "archive" && (
          <Suspense
            fallback={
              <LedgerTableSkeleton rows={6} label="Loading routine archive" />
            }
          >
            <RoutineArchiveTab />
          </Suspense>
        )}
        {activeTab === "upload" && (
          <Suspense
            fallback={
              <LedgerTableSkeleton rows={5} label="Loading routine uploader" />
            }
          >
            <UploadRoutineTab />
          </Suspense>
        )}
      </motion.div>
    </div>
  );
}
