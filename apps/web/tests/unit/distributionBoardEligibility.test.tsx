import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ManageCourseEligibilityPage } from "@/features/admin/pages/ManageCourseEligibilityPage";
import {
  deriveDistributionEligibilityPlan,
  resolveDistributionPairingsToEligibility,
  fetchEligibilityRecords,
  type CourseEligibilityRecord,
  type DistributionBoardSnapshot,
} from "@/features/admin/services/eligibilityService";
import {
  isPositiveIntegerBatch,
  normalizeBatchLabel,
  parseDistributionBoardRowsFromText,
  parseDistributionBoardRowsFromXlsxBytes,
} from "@/features/routine/services/workbookCourseScanner";
import { buildCourseDistributionXlsx } from "@/features/routine/services/distributionXlsxBuilder";

const mocks = vi.hoisted(() => ({
  fetchEligibilityRecords: vi.fn(),
  fetchFaculty: vi.fn(),
  fetchDynamicCourseOptions: vi.fn(),
  fetchAvailableSections: vi.fn(),
  fetchDistributionBoardSnapshot: vi.fn(),
  saveDistributionBoardSnapshot: vi.fn(),
  saveMatrixAndSyncEligibility: vi.fn(),
  clearDistributionBoardSnapshot: vi.fn(),
  resolveDistributionPairingsToEligibility: vi.fn(),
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
    saveDistributionBoardSnapshot: mocks.saveDistributionBoardSnapshot,
    saveMatrixAndSyncEligibility: mocks.saveMatrixAndSyncEligibility,
    clearDistributionBoardSnapshot: mocks.clearDistributionBoardSnapshot,
    resolveDistributionPairingsToEligibility:
      mocks.resolveDistributionPairingsToEligibility,
  };
});

vi.mock("@/features/admin/services/facultyService", () => ({
  fetchFaculty: mocks.fetchFaculty,
}));

vi.mock("@/features/auth/AuthProvider", () => ({
  useAuth: () => ({ isDevPreview: true }),
}));

function renderPage() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={["/admin/timetable/course-eligibility"]}>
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
      dept: "EEE",
      designation: "Lecturer",
      off_days: [],
      is_active: true,
      courses: [],
    },
  ]);
  mocks.fetchDynamicCourseOptions.mockResolvedValue([
    { code: "CSE-3111", title: "Software Engineering" },
  ]);
  mocks.fetchAvailableSections.mockResolvedValue(["66-A", "66-B"]);
  mocks.fetchDistributionBoardSnapshot.mockResolvedValue(null);
  mocks.saveDistributionBoardSnapshot.mockImplementation(async (input) => ({
    id: input.id ?? "board-1",
    sourceName: input.sourceName,
    sourceHash: input.sourceHash ?? null,
    sheetName: input.sheetName ?? "Course Distribution",
    rowCount: input.rows.length,
    rows: input.rows,
    resolvedAt: input.resolvedAt ?? null,
    updatedAt: "2026-12-05T12:00:00.000Z",
  }));
  mocks.saveMatrixAndSyncEligibility.mockImplementation(async (input) => ({
    snapshot: {
      id: input.id ?? "board-1",
      sourceName: input.sourceName,
      sourceHash: input.sourceHash ?? null,
      sheetName: input.sheetName ?? "Course Distribution",
      rowCount: input.rows.length,
      rows: input.rows,
      resolvedAt: "2026-12-05T12:00:00.000Z",
      updatedAt: "2026-12-05T12:00:00.000Z",
    },
    resolution: {
      upsertedCount: 1,
      mergedCount: 0,
      skippedBlockedCount: 0,
      alreadySavedCount: 0,
    },
  }));
  mocks.clearDistributionBoardSnapshot.mockResolvedValue(undefined);
  mocks.resolveDistributionPairingsToEligibility.mockResolvedValue({
    upsertedCount: 1,
    mergedCount: 0,
    skippedBlockedCount: 0,
    alreadySavedCount: 0,
  });
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("distribution board parsing, resolution & UI", () => {
  it("normalizes decimal batches (69.0 -> 69), course codes, and treats TBA/blank teachers as unassigned", async () => {
    expect(normalizeBatchLabel("69.0")).toBe("69");
    expect(normalizeBatchLabel(66.0)).toBe("66");
    expect(isPositiveIntegerBatch("69.0")).toBe(true);
    expect(isPositiveIntegerBatch("ARCH")).toBe(false);
    expect(isPositiveIntegerBatch("Retake")).toBe(false);

    const xlsxBytes = buildCourseDistributionXlsx([
      {
        id: "r1",
        batch: "66.0",
        section: "A",
        courseCode: "CSE- 3111",
        courseTitle: "Software Engineering",
        credit: 3,
        prerequisite: "",
        conductingDept: "CSE",
        students: 40,
        teacher: "abm",
        totalClasses: 28,
        classDuration: 1.5,
        classesPerWeek: 2,
      },
      {
        id: "r2",
        batch: "66",
        section: "B",
        courseCode: "CSE 3112",
        courseTitle: "Software Engineering Lab",
        credit: 1.5,
        prerequisite: "",
        conductingDept: "CSE",
        students: 40,
        teacher: "TBA",
        totalClasses: 28,
        classDuration: 1.5,
        classesPerWeek: 2,
      },
    ]);

    const rows = await parseDistributionBoardRowsFromXlsxBytes(xlsxBytes);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      batch: "66",
      section: "A",
      sectionKey: "66-A",
      courseCode: "CSE-3111",
      teacherAcronyms: ["ABM"],
    });
    expect(rows[1]).toMatchObject({
      batch: "66",
      section: "B",
      sectionKey: "66-B",
      courseCode: "CSE-3112",
      teacherAcronyms: [],
    });
  });

  it("derives idempotent resolution plan while preserving blocked rules and required constraints", async () => {
    const rows = parseDistributionBoardRowsFromText(
      [
        "Batch\tSection\tCourse Code\tCourse Title\tCredit\tPrerequisite\tConducting Dept\tNo. of Students\tTeacher",
        "66\tA\tCSE- 3111\tSoftware Engineering\t3\t\tCSE\t40\tABM",
        "66\tB\tCSE-3111\tSoftware Engineering\t3\t\tCSE\t40\tABM",
        "67\tA\tEEE-2101\tCircuits\t3\t\tEEE\t45\tZAA",
        "67\tB\tCSE-1101\tProgramming\t3\t\tCSE\t45\tTBA",
        "67\tC\tCSE-2101\tData Structures\t3\t\tCSE\t45\tMRA",
      ].join("\n"),
    );

    const existingRecords: CourseEligibilityRecord[] = [
      {
        id: "e1",
        acronym: "ABM",
        course_code: "CSE-3111",
        is_eligible: true,
        priority: 1,
        preferred_sections: ["66-A"],
        section_constraint_mode: "required",
        created_at: "2026-12-01T00:00:00Z",
        updated_at: "2026-12-01T00:00:00Z",
      },
      {
        id: "e2",
        acronym: "ZAA",
        course_code: "EEE-2101",
        is_eligible: false,
        priority: null,
        preferred_sections: [],
        section_constraint_mode: "none",
        created_at: "2026-12-01T00:00:00Z",
        updated_at: "2026-12-01T00:00:00Z",
      },
    ];

    const plan = deriveDistributionEligibilityPlan(rows, existingRecords);
    expect(plan.summary).toMatchObject({
      totalRows: 5,
      unassignedRows: 1,
      newPairings: 1, // MRA + CSE-2101
      mergePairings: 1, // ABM + CSE-3111 adds 66-B without downgrading required
      alreadySavedPairings: 0,
      blockedConflictPairings: 1, // ZAA + EEE-2101
      resolvablePairings: 2,
    });

    // Resolve using dev-preview store via actual module functions
    const actualEligibility = await vi.importActual<
      typeof import("@/features/admin/services/eligibilityService")
    >("@/features/admin/services/eligibilityService");

    // Seed devPreview store with existing records first
    await actualEligibility.upsertEligibilityRecord(
      {
        acronym: "ABM",
        course_code: "CSE-3111",
        is_eligible: true,
        priority: 1,
        preferred_sections: ["66-A"],
        section_constraint_mode: "required",
      },
      true,
    );
    await actualEligibility.upsertEligibilityRecord(
      {
        acronym: "ZAA",
        course_code: "EEE-2101",
        is_eligible: false,
      },
      true,
    );

    const res = await actualEligibility.resolveDistributionPairingsToEligibility(
      plan.pairings,
      true,
    );
    expect(res).toEqual({
      upsertedCount: 1,
      mergedCount: 1,
      skippedBlockedCount: 1,
      alreadySavedCount: 0,
    });

    const savedAfter = await actualEligibility.fetchEligibilityRecords(true);
    const abmRule = savedAfter.find(
      (r) => r.acronym === "ABM" && r.course_code === "CSE-3111",
    );
    const zaaRule = savedAfter.find(
      (r) => r.acronym === "ZAA" && r.course_code === "EEE-2101",
    );
    const mraRule = savedAfter.find(
      (r) => r.acronym === "MRA" && r.course_code === "CSE-2101",
    );

    expect(abmRule?.section_constraint_mode).toBe("required");
    expect(abmRule?.preferred_sections).toEqual(["66-A", "66-B"]);
    expect(zaaRule?.is_eligible).toBe(false); // Blocked rule preserved
    expect(mraRule?.is_eligible).toBe(true);
    expect(mraRule?.section_constraint_mode).toBe("required"); // Rigid default for sole teacher
    expect(mraRule?.preferred_sections).toEqual(["67-C"]);

    // Co-taught sections safely fall back to 'preferred' so they never collide on single-required-teacher
    const coTaughtRows = parseDistributionBoardRowsFromText(
      [
        "Batch\tSection\tCourse Code\tCourse Title\tCredit\tPrerequisite\tConducting Dept\tNo. of Students\tTeacher",
        "68\tA\tCSE-4101\tAI\t3\t\tCSE\t40\tABM / ZAA",
      ].join("\n"),
    );
    const coPlan = deriveDistributionEligibilityPlan(coTaughtRows, []);
    expect(coPlan.pairings).toHaveLength(2);
    expect(coPlan.pairings.every((p) => p.hasCoTaughtSection)).toBe(true);
    await actualEligibility.resolveDistributionPairingsToEligibility(
      coPlan.pairings,
      true,
      { sectionRuleMode: "required" },
    );
    const afterCoTaught = await actualEligibility.fetchEligibilityRecords(true);
    const coAbm = afterCoTaught.find(
      (r) => r.acronym === "ABM" && r.course_code === "CSE-4101",
    );
    expect(coAbm?.section_constraint_mode).toBe("preferred");

    // Running plan again is idempotent for ABM and MRA
    const secondPlan = deriveDistributionEligibilityPlan(rows, savedAfter);
    expect(secondPlan.summary.resolvablePairings).toBe(0);
    expect(secondPlan.summary.alreadySavedPairings).toBe(2);
    expect(secondPlan.summary.blockedConflictPairings).toBe(1);
  });

  it("hydrates persisted distribution board without file upload, supports dynamic filtering, and renders all 3 tabs", async () => {
    const persistedBoard: DistributionBoardSnapshot = {
      id: "board-persisted",
      sourceName: "Offered_Courses_Fall.xlsx",
      sourceHash: "abc123",
      sheetName: "Course Distribution",
      rowCount: 3,
      resolvedAt: null,
      updatedAt: "2026-12-05T10:00:00Z",
      rows: [
        {
          id: "row-1",
          batch: "66",
          section: "A",
          sectionKey: "66-A",
          courseCode: "CSE-3111",
          courseTitle: "Software Engineering",
          credit: 3,
          conductingDept: "CSE",
          teacherRaw: "ABM",
          teacherAcronyms: ["ABM"],
          isService: false,
          students: 40,
          classesPerWeek: 2,
        },
        {
          id: "row-2",
          batch: "67",
          section: "B",
          sectionKey: "67-B",
          courseCode: "EEE-2101",
          courseTitle: "Circuits",
          credit: 3,
          conductingDept: "EEE",
          teacherRaw: "ZAA",
          teacherAcronyms: ["ZAA"],
          isService: false,
          students: 42,
          classesPerWeek: 2,
        },
        {
          id: "row-3",
          batch: "ARCH",
          section: "A",
          sectionKey: "ARCH-A",
          courseCode: "CSE-1101",
          courseTitle: "Programming",
          credit: 3,
          conductingDept: "CSE",
          teacherRaw: "TBA",
          teacherAcronyms: [],
          isService: true,
          students: 40,
          classesPerWeek: 2,
        },
        {
          id: "row-4",
          batch: "69.0",
          section: "A",
          sectionKey: "69-A",
          courseCode: "CSE-1102",
          courseTitle: "Programming Lab",
          credit: 1.5,
          conductingDept: "CSE",
          teacherRaw: "UNKNOWN_T",
          teacherAcronyms: ["UNKNOWN_T"],
          isService: false,
          students: 40,
          classesPerWeek: 2,
        },
      ],
    };

    mocks.fetchDistributionBoardSnapshot.mockResolvedValue(persistedBoard);
    mocks.fetchEligibilityRecords.mockResolvedValue([
      {
        id: "elig-blocked",
        acronym: "ZAA",
        course_code: "EEE-2101",
        is_eligible: false,
        priority: null,
        preferred_sections: [],
        section_constraint_mode: "none",
        created_at: "2026-12-01T00:00:00Z",
        updated_at: "2026-12-01T00:00:00Z",
      },
    ]);

    const { container } = renderPage();

    // Redundant tabs and Add Rule modal button are removed
    expect(screen.queryByRole("button", { name: "By Teacher" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Saved Rules" })).toBeNull();
    expect(screen.queryByRole("button", { name: /Add Rule/i })).toBeNull();

    await screen.findByTestId("distribution-board-table");
    expect(screen.getByText("Offered_Courses_Fall.xlsx")).toBeTruthy();
    expect(screen.getByDisplayValue("CSE-3111")).toBeTruthy();
    expect(screen.getByDisplayValue("EEE-2101")).toBeTruthy();
    expect(screen.getAllByText("Blocked").length).toBeGreaterThanOrEqual(2);

    // Batch/cohort dropdown shows clean integer batches first (69, 67, 66 — never 69.0),
    // followed by non-numeric department/retake cohort labels (ARCH)
    const batchSelect = screen.getByLabelText(
      "Filter by batch",
    ) as HTMLSelectElement;
    const batchOptions = Array.from(batchSelect.options).map((o) => o.text);
    expect(batchOptions).toEqual([
      "All batches / cohorts",
      "Batch 69",
      "Batch 67",
      "Batch 66",
      "ARCH",
    ]);

    // Unlisted faculty is surfaced clearly without fabricating a record
    expect(
      screen.getByText(/Not in Faculty list — reassign or add in Faculty/i),
    ).toBeTruthy();

    // Dynamic department filter
    fireEvent.change(screen.getByLabelText("Filter by department"), {
      target: { value: "EEE" },
    });
    expect(screen.queryByDisplayValue("CSE-3111")).toBeNull();
    expect(screen.getByDisplayValue("EEE-2101")).toBeTruthy();

    // Reset filter, reassign teacher using active faculty selector, and save
    fireEvent.change(screen.getByLabelText("Filter by department"), {
      target: { value: "all" },
    });
    const teacherSelect = screen.getByLabelText("Teacher for CSE-3111 66-A");
    fireEvent.change(teacherSelect, { target: { value: "ZAA" } });
    fireEvent.click(screen.getByTestId("resolve-distribution-button"));

    await waitFor(() => {
      expect(mocks.saveMatrixAndSyncEligibility).toHaveBeenCalledTimes(1);
    });
    const savedArg = mocks.saveMatrixAndSyncEligibility.mock.calls[0]?.[0];
    expect(
      savedArg.rows.find((r: { id: string }) => r.id === "row-1")?.teacherAcronyms,
    ).toEqual(["ZAA"]);
    expect(
      savedArg.rows.find((r: { id: string }) => r.id === "row-4")?.batch,
    ).toBe("69");

    // Theme v3 safety checks (no filter: blur or in oklch)
    const html = container.innerHTML;
    expect(html).not.toContain("filter: blur(");
    expect(html).not.toContain("in oklch");
  });
});
