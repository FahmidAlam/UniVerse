import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ManageCourseEligibilityPage } from "@/features/admin/pages/ManageCourseEligibilityPage";

const mocks = vi.hoisted(() => ({
  fetchEligibilityRecords: vi.fn(),
  fetchFaculty: vi.fn(),
  fetchDynamicCourseOptions: vi.fn(),
  fetchAvailableSections: vi.fn(),
  fetchDistributionBoardSnapshot: vi.fn(),
  saveMatrixAndSyncEligibility: vi.fn(),
}));

vi.mock("@/features/admin/services/eligibilityService", async (importOriginal) => {
  const actual = await importOriginal<
    typeof import("@/features/admin/services/eligibilityService")
  >();
  return {
    ...actual,
    fetchEligibilityRecords: mocks.fetchEligibilityRecords,
    fetchDynamicCourseOptions: mocks.fetchDynamicCourseOptions,
    fetchAvailableSections: mocks.fetchAvailableSections,
    fetchDistributionBoardSnapshot: mocks.fetchDistributionBoardSnapshot,
    saveMatrixAndSyncEligibility: mocks.saveMatrixAndSyncEligibility,
    clearDistributionBoardSnapshot: vi.fn(),
    resolveDistributionPairingsToEligibility: vi.fn(),
  };
});

vi.mock("@/features/admin/services/facultyService", () => ({
  fetchFaculty: mocks.fetchFaculty,
}));

vi.mock("@/features/auth/AuthProvider", () => ({
  useAuth: () => ({ isDevPreview: true }),
}));

function renderPage(initialEntry = "/admin/timetable/course-eligibility") {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[initialEntry]}>
        <ManageCourseEligibilityPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  cleanup();
  mocks.fetchEligibilityRecords.mockResolvedValue([]);
  mocks.fetchFaculty.mockResolvedValue([
    {
      id: "faculty-abm",
      acronym: "ABM",
      full_name: "A. B. Member",
      dept: "CSE",
      designation: "Lecturer",
      off_days: [],
      is_active: true,
      courses: [],
    },
    {
      id: "faculty-zaa",
      acronym: "ZAA",
      full_name: "Z. A. Advisor",
      dept: "CSE",
      designation: "Lecturer",
      off_days: [],
      is_active: true,
      courses: [],
    },
  ]);
  mocks.fetchDynamicCourseOptions.mockResolvedValue([
    { code: "CSE-1101", title: "Programming" },
    { code: "CSE-1151", title: "Discrete Mathematics" },
  ]);
  mocks.fetchAvailableSections.mockResolvedValue(["66-A", "66-B"]);
  mocks.fetchDistributionBoardSnapshot.mockResolvedValue({
    id: "board-1",
    sourceName: "Semester_Matrix.xlsx",
    sourceHash: null,
    sheetName: "Course Distribution",
    rowCount: 1,
    resolvedAt: null,
    updatedAt: "2026-12-06T00:00:00Z",
    rows: [
      {
        id: "r1",
        batch: "66",
        section: "A",
        sectionKey: "66-A",
        courseCode: "CSE-1151",
        courseTitle: "Discrete Mathematics",
        credit: 3,
        conductingDept: "CSE",
        teacherRaw: "ZAA",
        teacherAcronyms: ["ZAA"],
        isService: false,
        students: 40,
        classesPerWeek: 2,
      },
    ],
  });
  mocks.saveMatrixAndSyncEligibility.mockImplementation(async (input) => ({
    snapshot: {
      id: "board-1",
      sourceName: input.sourceName,
      sourceHash: null,
      sheetName: "Course Distribution",
      rowCount: input.rows.length,
      rows: input.rows,
      resolvedAt: "2026-12-06T00:00:00Z",
      updatedAt: "2026-12-06T00:00:00Z",
    },
    resolution: {
      upsertedCount: 1,
      mergedCount: 0,
      skippedBlockedCount: 0,
      alreadySavedCount: 0,
    },
  }));
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("consolidated Course Matrix eligibility page", () => {
  it("renders single Course Matrix without redundant By Teacher or Saved Rules tabs and saves active teacher reassignment", async () => {
    renderPage();

    expect(screen.queryByRole("button", { name: "By Teacher" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Saved Rules" })).toBeNull();

    await screen.findByTestId("distribution-board-table");
    const teacherSelect = screen.getByLabelText(
      "Teacher for CSE-1151 66-A",
    ) as HTMLSelectElement;
    expect(teacherSelect.value).toBe("ZAA");

    fireEvent.change(teacherSelect, { target: { value: "ABM" } });
    fireEvent.click(screen.getByTestId("resolve-distribution-button"));

    await waitFor(() => {
      expect(mocks.saveMatrixAndSyncEligibility).toHaveBeenCalledTimes(1);
    });
    const payload = mocks.saveMatrixAndSyncEligibility.mock.calls[0]?.[0];
    expect(payload.rows[0].teacherAcronyms).toEqual(["ABM"]);
  });

  it("prefills the Course Matrix search from eligibility deep-link query params", async () => {
    renderPage(
      "/admin/timetable/course-eligibility?faculty=ZAA&course=CSE-1151",
    );

    await screen.findByTestId("distribution-board-table");
    const searchInput = screen.getByLabelText(
      "Search distribution board",
    ) as HTMLInputElement;
    expect(searchInput.value).toBe("CSE-1151");
    expect(screen.getAllByDisplayValue("CSE-1151").length).toBeGreaterThanOrEqual(2);
  });
});
