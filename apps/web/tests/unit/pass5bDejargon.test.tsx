import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { MotionConfig } from "motion/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/Tooltip";
import { AdminShell } from "@/features/admin/AdminShell";
import { GovernanceLedgerCard } from "@/features/admin/components/GovernanceLedgerCard";
import { AdminDashboardView } from "@/features/admin/pages/AdminDashboardPage";
import type { AdminDashboardCounts } from "@/features/admin/services/adminDashboardService";
import { AuthProvider } from "@/features/auth/AuthProvider";
import { SchedulingWorkbenchHeader } from "@/features/scheduling/components/SchedulingWorkbenchHeader";
import { resolveLiveSchedulingGates } from "@/features/scheduling/services/schedulingCapabilities";
import type { RevisionContext, SchedulingGateState } from "@/features/scheduling/types";
import { ThemeProvider } from "@/shared/theme/ThemeProvider";

vi.mock("@/features/scheduling/services/schedulingCapabilities", async () => {
  const actual = await vi.importActual<
    typeof import("@/features/scheduling/services/schedulingCapabilities")
  >("@/features/scheduling/services/schedulingCapabilities");
  return {
    ...actual,
    probeLiveSchedulingCapabilities: vi.fn().mockResolvedValue(
      actual.resolveLiveSchedulingGates({
        supabaseConfigured: true,
        isDevPreview: false,
        readRpcAvailable: true,
        appendRpcAvailable: true,
        scopeReadAuthorized: true,
        revisionRowExists: true,
        policySnapshotsAvailable: true,
        validationArtifactPayloadAvailable: true,
        catalogCoursesAvailable: true,
        sectionPoliciesAvailable: true,
        facultyExtendedAvailable: true,
        roomsExtendedAvailable: true,
        solverJobsAvailable: true,
        routineVersionSnapshotAvailable: true,
        routineTeacherCodesAvailable: true,
      }),
    ),
  };
});

function installDomMocks() {
  const store = new Map<string, string>();
  Object.defineProperty(window, "localStorage", {
    configurable: true,
    value: {
      get length() {
        return store.size;
      },
      clear: () => store.clear(),
      getItem: (key: string) => store.get(key) ?? null,
      key: (i: number) => Array.from(store.keys())[i] ?? null,
      removeItem: (key: string) => store.delete(key),
      setItem: (key: string, val: string) => store.set(key, String(val)),
    } satisfies Storage,
  });

  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }));

  globalThis.IntersectionObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof IntersectionObserver;

  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;

  Element.prototype.scrollIntoView = vi.fn();
}

function makeAllLiveGates(): SchedulingGateState {
  return resolveLiveSchedulingGates({
    supabaseConfigured: true,
    isDevPreview: false,
    readRpcAvailable: true,
    appendRpcAvailable: true,
    scopeReadAuthorized: true,
    revisionRowExists: true,
    policySnapshotsAvailable: true,
    validationArtifactPayloadAvailable: true,
    catalogCoursesAvailable: true,
    sectionPoliciesAvailable: true,
    facultyExtendedAvailable: true,
    roomsExtendedAvailable: true,
    solverJobsAvailable: true,
    routineVersionSnapshotAvailable: true,
    routineTeacherCodesAvailable: true,
  });
}

function makeDashboardCounts(): AdminDashboardCounts {
  return {
    profiles: 42,
    routines: 120,
    notifications: 8,
    timetableRooms: 18,
    timetableFaculty: 22,
    timetableCourseEligibility: 64,
    activeVersionLabel: "Spring 2026 · v2026.2",
    checkedAt: "2026-11-29T00:00:00.000Z",
    source: "supabase",
    batchLoadSummary: [{ batch: "Batch 58", slots: 60 }],
    roomCategorySummary: [],
    dailySlotLoadSummary: [{ day: "Sunday", shortDay: "Sun", slots: 24 }],
    r7AdvisoryCount: 0,
    activeRoutineEntries: 120,
    distinctNonTbaRooms: 12,
    tbaRoomEntriesCount: 0,
    roomCoveragePct: 67,
    roomLoadSummary: [{ room: "RAB-302", classes: 16 }],
    whitelists: 5,
    resources: 9,
    latestSolverRun: {
      id: "run-1",
      semesterLabel: "Spring 2026 · v2026.2",
      status: "done",
      rowCount: 120,
      createdAt: "2026-11-29T00:00:00.000Z",
    },
  };
}

beforeEach(() => {
  cleanup();
  installDomMocks();
  window.history.replaceState(null, "", "/admin/dashboard?preview=admin");
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("Pass 5B-2 — Plain-Language De-Jargoning & Removal of Implementation Chrome", () => {
  it("SchedulingWorkbenchHeader renders zero Design Preview, Gate A-D, Track 2, or raw hash strings", () => {
    const gates = makeAllLiveGates();
    const revision: RevisionContext = {
      revisionId: "rev-1",
      scopeId: "scope-1",
      departmentCode: "CSE",
      semester: "Spring 2026",
      revisionNumber: 3,
      revisionVersion: 7,
      status: "accepted",
      sourceFilename: "CD_Spring_2026.xlsx",
      sourceHash: "828aa479f0123456789abcdef",
      sheetName: "Distribution",
      totalRows: 48,
      correctionCount: 2,
      conflictCount: 0,
      acceptedAt: "2026-11-29T00:00:00.000Z",
    };

    const { rerender } = render(
      <SchedulingWorkbenchHeader
        mode="live"
        activeStage="distribution"
        onSelectStage={vi.fn()}
        gates={gates}
        revision={revision}
        freshness={{
          policySnapshotVersion: 1,
          policySnapshotStatus: "current",
          validationReportStatus: "current",
          solverCandidateStatus: "current",
        }}
        criticalReadinessCount={0}
      />,
    );

    const checkNoJargon = (text: string) => {
      expect(text).not.toContain("Design Preview");
      expect(text).not.toContain("Live Backend");
      expect(text).not.toContain("Gate A");
      expect(text).not.toContain("Gate B");
      expect(text).not.toContain("Gate C");
      expect(text).not.toContain("Gate D");
      expect(text).not.toContain("Gates A");
      expect(text).not.toContain("Track 2");
      expect(text).not.toContain("hash ");
      expect(text).not.toContain("Artifacts:");
    };

    checkNoJargon(document.body.textContent ?? "");
    expect(screen.getByText(/Rev #3 \(v7\)/)).toBeDefined();
    expect(screen.getByText(/48 offerings/)).toBeDefined();
    expect(screen.queryByTestId("workbench-service-unavailable-notice")).toBeNull();

    // Even when a gate is locked, render calm plain-English notice with zero Gate A-D jargon
    const lockedGates = resolveLiveSchedulingGates({
      supabaseConfigured: true,
      isDevPreview: false,
      readRpcAvailable: false,
      appendRpcAvailable: false,
      scopeReadAuthorized: false,
      revisionRowExists: false,
    });

    rerender(
      <SchedulingWorkbenchHeader
        mode="live"
        activeStage="distribution"
        onSelectStage={vi.fn()}
        gates={lockedGates}
        revision={null}
        freshness={{
          policySnapshotVersion: null,
          policySnapshotStatus: "missing",
          validationReportStatus: "missing",
          solverCandidateStatus: "missing",
        }}
        criticalReadinessCount={0}
      />,
    );

    checkNoJargon(document.body.textContent ?? "");
    expect(screen.getByTestId("workbench-service-unavailable-notice")).toBeDefined();
  });

  it("AdminDashboardView and GovernanceLedgerCard render zero Track 2 & Feature Governance or Live Persisted strings", () => {
    const liveGates = makeAllLiveGates();
    const counts = makeDashboardCounts();

    render(
      <MemoryRouter>
        <AdminDashboardView
          data={counts}
          liveGates={liveGates}
          isLoading={false}
          isFetching={false}
          isError={false}
          onRefresh={vi.fn()}
        />
        <GovernanceLedgerCard data={counts} liveGates={liveGates} />
      </MemoryRouter>,
    );

    const bodyText = document.body.textContent ?? "";
    expect(bodyText).toContain("Latest Solver Run");
    expect(bodyText).toContain("Governance & Campus Communications");
    expect(bodyText).not.toContain("Track 2 & Feature Governance");
    expect(bodyText).not.toContain("Live Persisted");
    expect(bodyText).not.toContain("Track 2");
    expect(bodyText).not.toContain("Gates A–D");
    expect(bodyText).not.toContain("Gates A–C");
  });

  it("AdminShell renders zero GATED or STAGED badges on Workbench, Courses, and Batches & Sections links", async () => {
    const qc = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    render(
      <ThemeProvider>
        <QueryClientProvider client={qc}>
          <MotionConfig reducedMotion="user">
            <TooltipProvider>
              <AuthProvider>
                <MemoryRouter initialEntries={["/admin/dashboard?preview=admin"]}>
                  <Routes>
                    <Route path="/admin" element={<AdminShell />}>
                      <Route path="dashboard" element={<div>Dashboard</div>} />
                    </Route>
                  </Routes>
                </MemoryRouter>
              </AuthProvider>
            </TooltipProvider>
          </MotionConfig>
        </QueryClientProvider>
      </ThemeProvider>,
    );

    const sidebar = screen.getByTestId("desktop-admin-sidebar");
    await waitFor(() => {
      expect(sidebar.textContent).toContain("Workbench");
      expect(sidebar.textContent).toContain("Courses");
      expect(sidebar.textContent).toContain("Batches & Sections");
    });

    expect(sidebar.textContent).not.toContain("GATED");
    expect(sidebar.textContent).not.toContain("STAGED");
    expect(document.body.textContent).not.toContain("Track 1");
  });
});
