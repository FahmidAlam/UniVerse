import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { MotionConfig } from "motion/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/Tooltip";
import { ThemeProvider } from "@/shared/theme/ThemeProvider";
import * as eligibilityService from "@/features/admin/services/eligibilityService";
import { GenerateRoutineTab } from "@/features/routine/components/GenerateRoutineTab";
import { AdminRoutinePage } from "@/features/routine/pages/AdminRoutinePage";
import {
  createFall2026SampleRows,
  useDistributionDraftStore,
} from "@/features/routine/store/distributionDraftStore";
import { useRoutineOperationsStore } from "@/features/routine/store/routineOperationsStore";

vi.mock("sonner", () => ({
  Toaster: () => null,
  toast: {
    dismiss: vi.fn(),
    success: vi.fn(),
    error: vi.fn(),
    message: vi.fn(),
    warning: vi.fn(),
  },
}));

vi.mock("@/features/auth/AuthProvider", () => ({
  useAuth: () => ({
    status: "authenticated",
    isDevPreview: true,
    profile: {
      id: "admin-1",
      name: "Committee Chair",
      email: "committee.cse@lus.ac.bd",
      role: "admin",
    },
    signOut: vi.fn().mockResolvedValue(undefined),
  }),
}));

beforeEach(() => {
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
      setItem: (key: string, value: string) => store.set(key, value),
    },
  });
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    value: () => ({
      matches: false,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }),
  });
  Element.prototype.scrollIntoView = vi.fn();
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
});

afterEach(async () => {
  cleanup();
  vi.restoreAllMocks();
  await eligibilityService.clearDistributionBoardSnapshot(true);
});

function wrap(ui: React.ReactElement, initialEntries = ["/admin/routine"]) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <ThemeProvider>
        <MotionConfig reducedMotion="user">
          <TooltipProvider>
            <MemoryRouter initialEntries={initialEntries}>{ui}</MemoryRouter>
          </TooltipProvider>
        </MotionConfig>
      </ThemeProvider>
    </QueryClientProvider>,
  );
}

describe("Pre-Demo Ecosystem Cohesion & Anti-Shadowing", () => {
  it("never lets untouched sample-* draft rows shadow DB-saved Course Matrix or leak fake rows when empty", async () => {
    // Seed untouched default sample-* rows into local draft store
    useDistributionDraftStore.setState({
      termLabel: "Fall 2026",
      rows: createFall2026SampleRows(14),
    });
    useRoutineOperationsStore.setState({ generateInputMode: "sheet" });

    // Case 1: Empty DB Course Matrix -> must show 0 offerings, NOT 15 hardcoded sample rows
    await eligibilityService.clearDistributionBoardSnapshot(true);
    const first = wrap(<GenerateRoutineTab onInspectInGrid={vi.fn()} />);

    const sheetToggle = await screen.findByTestId("input-mode-sheet");
    expect(sheetToggle.textContent).toContain("Saved Course Matrix (0)");
    expect(screen.getByTestId("generate-from-sheet-summary").textContent).toContain(
      "No offerings saved yet",
    );
    first.unmount();

    // Case 2: Saved DB Course Matrix (2 rows) -> must override untouched sample-* draft
    await eligibilityService.saveMatrixAndSyncEligibility(
      {
        id: null,
        sourceName: "Spring_2027_Matrix.xlsx",
        sourceHash: "abc123",
        sheetName: "Course Distribution",
        rows: [
          {
            id: "db-row-1",
            batch: "70",
            section: "A",
            sectionKey: "70-A",
            courseCode: "CSE-1101",
            courseTitle: "Structured Programming",
            credit: 3,
            conductingDept: "CSE",
            teacherRaw: "EBH",
            teacherAcronyms: ["EBH"],
            isService: false,
            students: 40,
            classesPerWeek: 2,
          },
          {
            id: "db-row-2",
            batch: "70",
            section: "B",
            sectionKey: "70-B",
            courseCode: "CSE-1103",
            courseTitle: "Discrete Math",
            credit: 3,
            conductingDept: "CSE",
            teacherRaw: "MFR",
            teacherAcronyms: ["MFR"],
            isService: false,
            students: 40,
            classesPerWeek: 2,
          },
        ],
      },
      [],
      true,
    );

    wrap(<GenerateRoutineTab onInspectInGrid={vi.fn()} />);
    await waitFor(() => {
      expect(screen.getByTestId("input-mode-sheet").textContent).toContain(
        "Saved Course Matrix (2)",
      );
    });
    expect(screen.getByTestId("generate-from-sheet-summary").textContent).toContain(
      "Spring_2027_Matrix.xlsx · 2 offerings ready",
    );
  });

  it("renders 4 streamlined Routine Operations tabs and redirects legacy ?tab=grid cleanly to Routine Matrix", async () => {
    wrap(
      <Routes>
        <Route path="/admin/routine" element={<AdminRoutinePage />} />
        <Route
          path="/admin/timetable/grid"
          element={<div data-testid="routine-matrix-destination">Routine Matrix Route</div>}
        />
      </Routes>,
      ["/admin/routine"],
    );

    expect(screen.getByRole("link", { name: /Generate Routine/i })).toBeTruthy();
    expect(screen.getByRole("link", { name: /Upload Routine/i })).toBeTruthy();
    expect(screen.getByRole("link", { name: /Manage Published/i })).toBeTruthy();
    expect(screen.getByRole("link", { name: /Archive/i })).toBeTruthy();
    expect(screen.getByRole("link", { name: /Course Matrix/i })).toBeTruthy();
    expect(screen.getByRole("link", { name: /Routine Matrix/i })).toBeTruthy();
    expect(screen.queryByRole("link", { name: /^2D Grid$/i })).toBeNull();
    expect(screen.queryByRole("link", { name: /^Distribution Sheet$/i })).toBeNull();

    cleanup();

    // Legacy ?tab=grid must redirect cleanly to /admin/timetable/grid
    wrap(
      <Routes>
        <Route path="/admin/routine" element={<AdminRoutinePage />} />
        <Route
          path="/admin/timetable/grid"
          element={<div data-testid="routine-matrix-destination">Routine Matrix Route</div>}
        />
      </Routes>,
      ["/admin/routine?tab=grid"],
    );

    expect(await screen.findByTestId("routine-matrix-destination")).toBeTruthy();
  });
});
