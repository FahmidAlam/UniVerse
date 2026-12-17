import fs from "node:fs";
import path from "node:path";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/Tooltip";
import {
  clearDistributionBoardSnapshot,
  saveDistributionBoardSnapshot,
} from "@/features/admin/services/courseAssignmentsService";
import { GenerateRoutineTab } from "@/features/routine/components/GenerateRoutineTab";
import { SolverExecutionConduit } from "@/features/routine/components/SolverExecutionConduit";
import { buildCourseDistributionXlsx } from "@/features/routine/services/distributionXlsxBuilder";
import { submitGenerationJob } from "@/features/routine/services/timetableEngineService";
import {
  detectSemesterLabelFromXlsxBytes,
  extractSemesterFromText,
} from "@/features/routine/services/workbookSemesterScanner";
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

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  useRoutineOperationsStore.getState().clearWorkbook();
});

function renderWithProviders(ui: React.ReactElement) {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={qc}>
      <TooltipProvider>
        <MemoryRouter>{ui}</MemoryRouter>
      </TooltipProvider>
    </QueryClientProvider>,
  );
}

describe("Hybrid semester detection, FormData wiring & tactile solver UI", () => {
  it("reads the semester from a file name", () => {
    expect(
      extractSemesterFromText("Main_Distribution_Fall26.xlsx"),
    ).toBe("Fall-2026");
    expect(extractSemesterFromText("random_workbook.xlsx")).toBeNull();
  });

  it("forwards optional semester_label in submitGenerationJob FormData", async () => {
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(
        new Response(JSON.stringify({ job_id: "job-abc123" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      );

    await submitGenerationJob({
      file: new Blob(["pk"], { type: "application/octet-stream" }),
      configJson: "{}",
      timeLimitS: 60,
      semesterLabel: "Fall-2026",
    });

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const body = fetchSpy.mock.calls[0]?.[1]?.body as FormData;
    expect(body).toBeInstanceOf(FormData);
    expect(body.get("semester_label")).toBe("Fall-2026");
  });
  it("renders connected 4-stage SolverExecutionConduit with ActionCopyButton and elapsed pill", () => {
    renderWithProviders(
      <SolverExecutionConduit
        jobId="job-7788"
        activeStageIdx={2}
        isBusy={true}
        isDone={false}
        isError={false}
        elapsedText="01:24"
      />,
    );

    expect(screen.getByTestId("solver-timeline-panel")).toBeTruthy();
    expect(screen.getByText("Job job-7788")).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Copy job ID job-7788" }),
    ).toBeTruthy();
    expect(screen.getByTestId("solver-elapsed-pill").textContent).toContain(
      "Elapsed 01:24",
    );
    expect(
      screen.getByText("Queued").closest("li")?.getAttribute("data-state"),
    ).toBe("completed");
    expect(
      screen.getByText("Ingesting").closest("li")?.getAttribute("data-state"),
    ).toBe("completed");
    expect(
      screen.getByText("CP-SAT Solving").closest("li")?.getAttribute("data-state"),
    ).toBe("active");
    expect(
      screen.getByText("Rendering").closest("li")?.getAttribute("data-state"),
    ).toBe("pending");
  });

  it("enforces zero filter:blur() or color-mix(... in oklch) in touched UI files", () => {
    const filesToCheck = [
      path.resolve(
        process.cwd(),
        "src/features/routine/components/SolverExecutionConduit.tsx",
      ),
      path.resolve(
        process.cwd(),
        "src/features/routine/components/GenerateRoutineTab.tsx",
      ),
      path.resolve(
        process.cwd(),
        "src/features/scheduling/pages/CommitteeRulesPage.tsx",
      ),
    ];
    for (const filePath of filesToCheck) {
      const content = fs.readFileSync(filePath, "utf8");
      expect(content).not.toMatch(/blur\(/);
      expect(content).not.toMatch(/in oklch/);
    }
  });
});
