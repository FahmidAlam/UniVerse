import fs from "node:fs";
import path from "node:path";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MotionConfig } from "motion/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CommandPalette } from "@/components/ui/CommandPalette";
import { MasterDetailShell } from "@/components/ui/MasterDetailShell";
import type { SchedulingGateState } from "@/features/scheduling/types";

const celebrateMilestoneMock = vi.fn(() => true);

vi.mock("@/shared/lib/celebrateMilestone", () => ({
  celebrateMilestone: (...args: unknown[]) => celebrateMilestoneMock(...args),
}));

vi.mock("@/features/auth/AuthProvider", () => ({
  useAuth: () => ({
    isDevPreview: true,
    profile: {
      id: "admin-1",
      email: "committee.cse@lus.ac.bd",
      role: "admin",
      name: "Committee Chair",
    },
  }),
}));

vi.mock("@/features/routine/services/engineConfig", () => ({
  fetchBaselineConfigAndBuild: vi.fn(async () => ({
    baselineCounts: {
      rooms: 20,
      activeRooms: 20,
      faculty: 30,
      activeFaculty: 30,
      eligibility: 120,
      hasSettings: true,
    },
    config: {
      rooms: {},
      faculty: {},
      course_eligibility: {},
      settings: {},
    },
  })),
  countRoomsInConfig: vi.fn(() => 20),
}));

vi.mock("@/features/routine/services/routineService", () => ({
  fetchRoutines: vi.fn(async () => []),
  isRoutineTeacherCodesLive: vi.fn(async () => true),
}));

vi.mock("@/features/scheduling/services/schedulingCapabilities", () => ({
  probeLiveSchedulingCapabilities: vi.fn(async () => null),
}));

import { GenerateRoutineTab } from "@/features/routine/components/GenerateRoutineTab";
import { useRoutineOperationsStore } from "@/features/routine/store/routineOperationsStore";

function makePassingResult() {
  return {
    rows: [
      {
        day: "Sunday",
        time_start: "08:50:00",
        time_end: "09:50:00",
        subject_code: "CSE-3101",
        subject_name: "Algorithms",
        teacher_code: "KJH",
        room: "RAB-302",
        batch: "60",
        section: "A",
        semester: "5",
        is_lab: false,
      },
    ],
    service_rows: [],
    has_workbook: true,
    stats: {
      total_sessions: 1,
      solve_time_s: 1.2,
      status: "OPTIMAL",
    },
    validation: {
      ok: true,
      hard_violations: {},
      soft_metrics: {},
    },
    report: {},
  };
}

beforeEach(() => {
  celebrateMilestoneMock.mockClear();
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
  if (!Element.prototype.scrollIntoView) {
    Element.prototype.scrollIntoView = () => {};
  }
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches: query.includes("min-width: 1100px"),
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }));
});

afterEach(() => {
  cleanup();
  useRoutineOperationsStore.setState({
    jobId: null,
    solverPhase: "idle",
    candidateResult: null,
    runWasPrivatePreview: false,
    loadedProfile: null,
  });
  vi.restoreAllMocks();
});

describe("Pass 4 Admin Power-User Polish", () => {
  it("MasterDetailShell renders react-resizable-panels v4 Group/Panel/Separator on desktop when open and hides handle when closed", () => {
    const onClose = vi.fn();
    const { rerender } = render(
      <MotionConfig reducedMotion="always">
        <MasterDetailShell
          detailOpen={true}
          onRequestClose={onClose}
          detailTitle="Archive Snapshot"
          detailSubtitle="Spring 2026"
          master={<div>Master Ledger Table</div>}
          detail={<div>Inspector Metadata</div>}
        />
      </MotionConfig>,
    );

    expect(screen.getByTestId("master-detail-split-group")).toBeTruthy();
    const handle = screen.getByTestId("master-detail-resize-handle");
    expect(handle.getAttribute("aria-label")).toBe("Resize detail inspector");
    expect(screen.getByTestId("master-detail-inspector").textContent).toContain(
      "Inspector Metadata",
    );

    rerender(
      <MotionConfig reducedMotion="always">
        <MasterDetailShell
          detailOpen={false}
          onRequestClose={onClose}
          detailTitle="Archive Snapshot"
          master={<div>Master Ledger Table</div>}
          detail={<div>Inspector Metadata</div>}
        />
      </MotionConfig>,
    );

    expect(screen.queryByTestId("master-detail-resize-handle")).toBeNull();
    expect(screen.queryByTestId("master-detail-inspector")).toBeNull();
    expect(document.body.textContent).toContain("Master Ledger Table");
  });

  it("CommandPalette opens with frosted Observatory hints and filters Routine Workspaces", () => {
    render(
      <MemoryRouter>
        <CommandPalette open={true} onOpenChange={vi.fn()} />
      </MemoryRouter>,
    );

    expect(screen.getByTestId("command-palette-dialog")).toBeTruthy();
    const paletteText = document.body.textContent ?? "";
    expect(paletteText).toContain("Courses");
    expect(paletteText).toContain("Batches & Sections");
    expect(paletteText).toContain("Workbench");
    expect(paletteText).not.toMatch(/\b(?:STAGED|GATED)\b/);
    const hints = screen.getByTestId("command-palette-hints");
    expect(hints.textContent).toContain("Navigate");
    expect(hints.textContent).toContain("Open");
    expect(hints.textContent).toContain("Close");

    const input = screen.getByPlaceholderText(/Jump to dashboard/i);
    fireEvent.change(input, { target: { value: "Archive" } });
    expect(document.body.textContent).toContain("Routine Archive");
  });

  it("CommandPalette resolves live catalog state and keeps Workbench fail-closed", () => {
    const makeGate = (
      key: "gateA" | "gateB" | "gateC" | "gateD",
      code: "A" | "B" | "C" | "D",
      unlocked: boolean,
    ) => ({
      key,
      code,
      label: `Gate ${code}`,
      contractName: `Gate ${code} contract`,
      unlocked,
      reason: unlocked ? "Verified" : "Contract not ready",
    });
    const liveGates: SchedulingGateState = {
      gateA: makeGate("gateA", "A", true),
      gateB: makeGate("gateB", "B", true),
      gateC: makeGate("gateC", "C", true),
      gateD: makeGate("gateD", "D", false),
      catalogs: {
        coursesLive: true,
        batchesLive: true,
        facultyExtendedLive: true,
        roomsExtendedLive: true,
        coTeacherStorageLive: true,
      },
      probedAt: "2026-11-28T00:00:00.000Z",
    };

    render(
      <MemoryRouter>
        <CommandPalette
          open={true}
          onOpenChange={vi.fn()}
          liveGates={liveGates}
        />
      </MemoryRouter>,
    );

    expect(
      screen.getByTestId("command-palette-item-admin.courses").getAttribute(
        "data-capability-status",
      ),
    ).toBe("live-persisted");
    expect(
      screen.getByTestId("command-palette-item-admin.batches").getAttribute(
        "data-capability-status",
      ),
    ).toBe("live-persisted");
    expect(
      screen.getByTestId("command-palette-item-admin.scheduling").getAttribute(
        "data-capability-status",
      ),
    ).toBe("fail-closed-gate");
    expect(document.body.textContent).not.toMatch(/\b(?:STAGED|GATED)\b/);
  });

  it("GenerateRoutineTab fires celebrateMilestone('validation') once per passing jobId, skips failed validation, and renders HoldToConfirmButton in Publish modal", async () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false, staleTime: Infinity } },
    });
    queryClient.setQueryData(["admin-engine-baseline-config", true], {
      baselineCounts: {
        rooms: 20,
        activeRooms: 20,
        faculty: 30,
        activeFaculty: 30,
        eligibility: 120,
        hasSettings: true,
      },
      config: {
        rooms: {},
        faculty: {},
        course_eligibility: {},
        settings: {},
      },
    });
    queryClient.setQueryData(["admin-routines", true], []);
    queryClient.setQueryData(["routine-teacher-codes-live", true], true);

    // 1. Failing validation must never fire celebration
    useRoutineOperationsStore.setState({
      jobId: "job-fail-1",
      solverPhase: "done",
      candidateResult: {
        ...makePassingResult(),
        validation: {
          ok: false,
          hard_violations: { room_double_booking: 2 },
          soft_metrics: {},
        },
      } as never,
      runWasPrivatePreview: false,
      loadedProfile: null,
    });

    const { rerender } = render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <MotionConfig reducedMotion="always">
            <GenerateRoutineTab />
          </MotionConfig>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(celebrateMilestoneMock).not.toHaveBeenCalled();
    });

    // 2. Passing 20/20 job fires celebrateMilestone("validation") once for that jobId
    useRoutineOperationsStore.setState({
      jobId: "job-pass-42",
      solverPhase: "done",
      candidateResult: makePassingResult() as never,
      runWasPrivatePreview: false,
      loadedProfile: null,
    });

    rerender(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <MotionConfig reducedMotion="always">
            <GenerateRoutineTab />
          </MotionConfig>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(celebrateMilestoneMock).toHaveBeenCalledTimes(1);
      expect(celebrateMilestoneMock).toHaveBeenCalledWith("validation");
    });

    // Re-rendering with same jobId does NOT replay celebration
    rerender(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <MotionConfig reducedMotion="always">
            <GenerateRoutineTab />
          </MotionConfig>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    expect(celebrateMilestoneMock).toHaveBeenCalledTimes(1);

    // 3. Publish confirmation modal renders HoldToConfirmButton
    const openPublishBtn = await screen.findByRole("button", {
      name: /Publish to Active Routine/i,
    });
    await waitFor(() => {
      expect((openPublishBtn as HTMLButtonElement).disabled).toBe(false);
    });
    fireEvent.click(openPublishBtn);

    const holdBtn = await screen.findByTestId("generate-confirm-publish-btn");
    expect(holdBtn.getAttribute("data-hold-status")).toBe("idle");
    expect(holdBtn.textContent).toContain("Publish Now");
  });

  it("enforces zero filter:blur( animations, zero color-mix(in oklch, and zero forbidden packages across Pass 4 files", () => {
    const pass4Files = [
      "../../src/components/ui/BentoGauge.tsx",
      "../../src/components/ui/MasterDetailShell.tsx",
      "../../src/components/ui/CommandPalette.tsx",
      "../../src/components/ui/DropdownMenu.tsx",
      "../../src/components/ui/Dialog.tsx",
      "../../src/components/ui/HoldToConfirmButton.tsx",
      "../../src/components/ui/ActionSwapCascade.tsx",
      "../../src/features/routine/components/AcademicTimetableMatrix.tsx",
      "../../src/features/routine/components/CommitteeDaySheetView.tsx",
      "../../src/features/routine/components/GenerateRoutineTab.tsx",
      "../../src/features/routine/components/UploadRoutineTab.tsx",
      "../../src/features/routine/components/RoutineArchiveTab.tsx",
      "../../src/features/admin/pages/CampusBroadcastPage.tsx",
      "../../src/features/admin/pages/TimetableSettingsPage.tsx",
      "../../src/features/admin/AdminShell.tsx",
    ];

    const forbiddenPkgs = [
      "framer-motion",
      "lucide-react",
      "@remixicon/react",
      "next-themes",
      "@base-ui/react",
      "react-aria-components",
    ];

    for (const rel of pass4Files) {
      const src = fs.readFileSync(path.resolve(__dirname, rel), "utf8");
      expect(src).not.toMatch(/filter\s*:\s*[^;]*blur\(/i);
      expect(src).not.toMatch(/in\s+oklch/i);
      for (const pkg of forbiddenPkgs) {
        expect(src).not.toContain(`"${pkg}"`);
        expect(src).not.toContain(`'${pkg}'`);
      }
    }
  });
});
