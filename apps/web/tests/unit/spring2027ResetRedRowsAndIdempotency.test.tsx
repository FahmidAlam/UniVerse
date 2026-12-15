import { readFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  boardRowsToOfferingRows,
  clearDistributionBoardSnapshot,
  fetchDistributionBoardSnapshot,
  fetchEligibilityRecords,
  resetCourseMatrixAndEligibility,
  saveMatrixAndSyncEligibility,
} from "@/features/admin/services/eligibilityService";
import {
  fetchCatalogCourses,
  seedCoursesFromActiveRoutine,
  upsertCatalogCourseByCode,
} from "@/features/admin/services/coursesService";
import {
  fetchSectionPolicies,
  seedSectionsFromActiveRoutine,
} from "@/features/admin/services/batchesService";
import {
  fetchTimetableSettings,
  saveTimetableSettings,
} from "@/features/admin/services/settingsService";
import {
  computeDistributionSessions,
  isLabCourseCode,
} from "@/features/routine/services/distributionXlsxBuilder";
import {
  parseDistributionBoardRowsFromXlsxBytes,
  recommendedWeeklySessionsForCourse,
  scanCoursesFromXlsxBytes,
  type DistributionBoardRow,
} from "@/features/routine/services/workbookCourseScanner";
import {
  isRedRgbHex,
  parseWorkbookStyleFlags,
  parseWorksheetRows,
  scanTeachersFromXlsxBytes,
} from "@/features/routine/services/workbookFacultyScanner";
import { SolverExecutionConduit } from "@/features/routine/components/SolverExecutionConduit";
import { SolverDiagnosticsPanel } from "@/features/routine/components/SolverDiagnosticsPanel";
import { useRoutineOperationsStore } from "@/features/routine/store/routineOperationsStore";
import { ManageCourseEligibilityPage } from "@/features/admin/pages/ManageCourseEligibilityPage";
import type { RoutineRow } from "@/features/routine/types";

vi.mock("@/features/auth/AuthProvider", () => ({
  useAuth: () => ({ isDevPreview: true }),
}));

const SPRING_2027_XLSX_PATH = resolve(
  __dirname,
  "../../../../workbook/new/Track Main_Distribution_Spring_2027.xlsx",
);

describe("Spring 2027 Red-Row Filtering, Credit Precedence, Clean Reset & Save Idempotency", () => {
  beforeEach(async () => {
    if (typeof window !== "undefined") {
      try {
        window.localStorage?.clear?.();
      } catch {
        // Ignore jsdom/Node storage restrictions
      }
      try {
        window.sessionStorage?.clear?.();
      } catch {
        // Ignore jsdom/Node storage restrictions
      }
    }
    await resetCourseMatrixAndEligibility(true);
    useRoutineOperationsStore.getState().resetSolveState();
  });

  it("identifies red RGB fills/fonts accurately while keeping yellow, blue, orange, and gray valid", () => {
    expect(isRedRgbHex("FFFF0000")).toBe(true);
    expect(isRedRgbHex("FFCC0000")).toBe(true);
    expect(isRedRgbHex("FFFFC7CE")).toBe(true);
    expect(isRedRgbHex("FFF4CCCC")).toBe(true);
    expect(isRedRgbHex("FFFFFF00")).toBe(false); // Yellow GED
    expect(isRedRgbHex("FF6D9EEB")).toBe(false); // Blue EEE/PHY
    expect(isRedRgbHex("FFFF9900")).toBe(false); // Orange
    expect(isRedRgbHex("FFEFEFEF")).toBe(false); // Gray CSE
    expect(isRedRgbHex("FFFFFFFF")).toBe(false); // White
  });

  it("skips red-fill, red-font, struck-through, and explicitly excluded rows in OOXML parser while retaining valid offerings", () => {
    const stylesXml = `<?xml version="1.0" encoding="UTF-8"?>
      <styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
        <fonts count="3">
          <font><color rgb="FF000000"/></font>
          <font><color rgb="FFCC0000"/></font>
          <font><strike/><color rgb="FF000000"/></font>
        </fonts>
        <fills count="4">
          <fill><patternFill patternType="none"/></fill>
          <fill><patternFill patternType="solid"><fgColor rgb="FFFF0000"/></patternFill></fill>
          <fill><patternFill patternType="solid"><fgColor rgb="FFFFFF00"/></patternFill></fill>
          <fill><patternFill patternType="solid"><fgColor rgb="FF6D9EEB"/></patternFill></fill>
        </fills>
        <cellXfs count="6">
          <xf fontId="0" fillId="0"/>
          <xf fontId="0" fillId="1"/>
          <xf fontId="0" fillId="2"/>
          <xf fontId="0" fillId="3"/>
          <xf fontId="1" fillId="0"/>
          <xf fontId="2" fillId="0"/>
        </cellXfs>
      </styleSheet>`;

    const sheetXml = `<?xml version="1.0" encoding="UTF-8"?>
      <worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
        <sheetData>
          <row r="5">
            <c r="A5" t="inlineStr"><is><t>Batch</t></is></c>
            <c r="B5" t="inlineStr"><is><t>Section</t></is></c>
            <c r="C5" t="inlineStr"><is><t>Course Code</t></is></c>
            <c r="D5" t="inlineStr"><is><t>Course Title</t></is></c>
            <c r="I5" t="inlineStr"><is><t>Teacher</t></is></c>
            <c r="M5" t="inlineStr"><is><t>Exclude</t></is></c>
          </row>
          <row r="6">
            <c r="A6" s="0" t="inlineStr"><is><t>70</t></is></c>
            <c r="B6" s="0" t="inlineStr"><is><t>A</t></is></c>
            <c r="C6" s="2" t="inlineStr"><is><t>GED-1131</t></is></c>
            <c r="D6" s="2" t="inlineStr"><is><t>Basic English</t></is></c>
            <c r="I6" s="0" t="inlineStr"><is><t>SH</t></is></c>
          </row>
          <row r="7">
            <c r="A7" s="0" t="inlineStr"><is><t>69</t></is></c>
            <c r="B7" s="0" t="inlineStr"><is><t>A</t></is></c>
            <c r="C7" s="3" t="inlineStr"><is><t>EEE-1222</t></is></c>
            <c r="D7" s="3" t="inlineStr"><is><t>Electrical Circuits Lab</t></is></c>
            <c r="I7" s="0" t="inlineStr"><is><t>MRI</t></is></c>
          </row>
          <row r="8">
            <c r="A8" s="1" t="inlineStr"><is><t>EEE</t></is></c>
            <c r="B8" s="1" t="inlineStr"><is><t>WD</t></is></c>
            <c r="C8" s="1" t="inlineStr"><is><t>CSE-1271</t></is></c>
            <c r="D8" s="1" t="inlineStr"><is><t>Other Dept Course</t></is></c>
            <c r="I8" s="1" t="inlineStr"><is><t>N4</t></is></c>
          </row>
          <row r="9">
            <c r="A9" s="1"/>
            <c r="B9" s="1"/>
            <c r="C9" s="1" t="inlineStr"><is><t>ACM-2000</t></is></c>
            <c r="I9" s="1" t="inlineStr"><is><t>EMT</t></is></c>
          </row>
          <row r="10">
            <c r="A10" s="0" t="inlineStr"><is><t>66</t></is></c>
            <c r="B10" s="0" t="inlineStr"><is><t>A</t></is></c>
            <c r="C10" s="4" t="inlineStr"><is><t>CSE-9991</t></is></c>
            <c r="I10" s="0" t="inlineStr"><is><t>DROP1</t></is></c>
          </row>
          <row r="11">
            <c r="A11" s="0" t="inlineStr"><is><t>66</t></is></c>
            <c r="B11" s="0" t="inlineStr"><is><t>B</t></is></c>
            <c r="C11" s="5" t="inlineStr"><is><t>CSE-9992</t></is></c>
            <c r="I11" s="0" t="inlineStr"><is><t>DROP2</t></is></c>
          </row>
          <row r="12">
            <c r="A12" s="0" t="inlineStr"><is><t>66</t></is></c>
            <c r="B12" s="0" t="inlineStr"><is><t>C</t></is></c>
            <c r="C12" s="0" t="inlineStr"><is><t>CSE-9993</t></is></c>
            <c r="I12" s="0" t="inlineStr"><is><t>DROP3</t></is></c>
            <c r="M12" s="0" t="inlineStr"><is><t>Exclude</t></is></c>
          </row>
        </sheetData>
      </worksheet>`;

    const flags = parseWorkbookStyleFlags(stylesXml);
    const rows = parseWorksheetRows(sheetXml, [], flags);
    // Header row 5 + valid rows 6 and 7 ONLY (rows 8-12 all skipped!)
    expect(Array.from(rows.keys()).sort((a, b) => a - b)).toEqual([5, 6, 7]);
  });

  it("skips all red-marked other-department rows when scanning real Spring 2027 workbook", async () => {
    if (!existsSync(SPRING_2027_XLSX_PATH)) return;
    const bytes = new Uint8Array(readFileSync(SPRING_2027_XLSX_PATH));

    const [teachers, courses, boardRows] = await Promise.all([
      scanTeachersFromXlsxBytes(bytes),
      scanCoursesFromXlsxBytes(bytes),
      parseDistributionBoardRowsFromXlsxBytes(bytes),
    ]);

    const acronyms = new Set(teachers.map((t) => t.acronym));
    expect(acronyms.has("EMT")).toBe(false);
    expect(acronyms.has("EBH")).toBe(true);
    expect(acronyms.has("MRI")).toBe(true);

    const courseCodes = new Set(courses.map((c) => c.code));
    expect(courseCodes.has("CSE-1271")).toBe(false);
    expect(courseCodes.has("CSE-1272")).toBe(false);
    expect(courseCodes.has("CSE-2172")).toBe(false);
    expect(courseCodes.has("GED-1122")).toBe(false);
    // Project/Thesis rows are strictly excluded from routine generation & room pools
    expect(courseCodes.has("CSE-3240")).toBe(false);
    expect(courseCodes.has("CSE-4140")).toBe(false);
    expect(courseCodes.has("CSE-4240")).toBe(false);
    expect(courseCodes.has("CSE-4267")).toBe(true);
    expect(courseCodes.has("EEE-1222")).toBe(true);
    expect(courseCodes.has("PHY-1272")).toBe(true);

    // Zero other-department cohorts and zero Project rows in parsed board rows
    const batches = new Set(boardRows.map((r) => r.batch));
    expect(batches.has("CE")).toBe(false);
    expect(batches.has("EEE")).toBe(false);
    expect(batches.has("BuA")).toBe(false);
    expect(batches.has("THM")).toBe(false);
    expect(batches.has("ENG")).toBe(false);
    expect(boardRows.some((r) => r.courseCode === "CSE-3240")).toBe(false);
    expect(boardRows.some((r) => r.courseCode === "CSE-4140")).toBe(false);
    expect(boardRows.some((r) => r.courseCode === "CSE-4240")).toBe(false);
  });

  it("enforces committee credit-to-weekly-class rules over stale workbook Class/Week values", () => {
    expect(isLabCourseCode("GED-1116", "Sustainable Development", 3.0)).toBe(false);
    expect(isLabCourseCode("EEE-1222", "Electrical Circuits Lab", 1.0)).toBe(true);

    expect(
      computeDistributionSessions(1.0, 14, true).classesPerWeek,
    ).toBe(1);
    expect(
      computeDistributionSessions(1.5, 14, true).classesPerWeek,
    ).toBe(2);
    expect(
      computeDistributionSessions(2.0, 14, true).classesPerWeek,
    ).toBe(3);
    expect(
      computeDistributionSessions(2.0, 14, false, {
        lowCreditCseTheoryConsecutive: false,
        title: "Introduction to Computers",
      }).classesPerWeek,
    ).toBe(1);
    expect(
      computeDistributionSessions(2.0, 14, false, {
        lowCreditCseTheoryConsecutive: false,
        title: "Machine Learning",
      }).classesPerWeek,
    ).toBe(2);

    expect(
      recommendedWeeklySessionsForCourse({
        credit: 2.0,
        classType: "theory",
        code: "CSE-4267",
        title: "Machine Learning",
        lowCreditCseTheoryConsecutive: false,
      }),
    ).toBe(2);

    const rowsWithBrokenWorkbookCounts: DistributionBoardRow[] = [
      {
        id: "r-3cr",
        batch: "66",
        section: "A",
        sectionKey: "66-A",
        courseCode: "CSE-2101",
        courseTitle: "Algorithms",
        credit: 3.0,
        conductingDept: "CSE",
        teacherRaw: "EBH",
        teacherAcronyms: ["EBH"],
        isService: false,
        students: 45,
        classesPerWeek: 3, // WRONG workbook value
      },
      {
        id: "r-2cr-single",
        batch: "70",
        section: "A",
        sectionKey: "70-A",
        courseCode: "CSE-1101",
        courseTitle: "Introduction to Computers",
        credit: 2.0,
        conductingDept: "CSE",
        teacherRaw: "AFZ",
        teacherAcronyms: ["AFZ"],
        isService: false,
        students: 45,
        classesPerWeek: 3, // WRONG Spring 2027 formula value
      },
      {
        id: "r-2cr-ml",
        batch: "62",
        section: "A",
        sectionKey: "62-A",
        courseCode: "CSE-4267",
        courseTitle: "Machine Learning",
        credit: 2.0,
        conductingDept: "CSE",
        teacherRaw: "MKH",
        teacherAcronyms: ["MKH"],
        isService: false,
        students: 45,
        classesPerWeek: 3, // WRONG Spring 2027 formula value
      },
      {
        id: "r-1cr-lab",
        batch: "69",
        section: "A",
        sectionKey: "69-A",
        courseCode: "EEE-1222",
        courseTitle: "Electrical Circuits Lab",
        credit: 1.0,
        conductingDept: "EEE",
        teacherRaw: "MRI",
        teacherAcronyms: ["MRI"],
        isService: false,
        students: 45,
        classesPerWeek: 3, // WRONG Spring 2027 formula value
      },
      {
        id: "r-15cr-lab",
        batch: "66",
        section: "A",
        sectionKey: "66-A",
        courseCode: "CSE-2102",
        courseTitle: "Algorithms Lab",
        credit: 1.5,
        conductingDept: "CSE",
        teacherRaw: "EBH",
        teacherAcronyms: ["EBH"],
        isService: false,
        students: 45,
        classesPerWeek: 3, // WRONG
      },
      {
        id: "r-2cr-lab",
        batch: "63",
        section: "A",
        sectionKey: "63-A",
        courseCode: "CSE-4116",
        courseTitle: "Web Technologies",
        credit: 2.0,
        conductingDept: "CSE",
        teacherRaw: "JIM",
        teacherAcronyms: ["JIM"],
        isService: false,
        students: 45,
        classesPerWeek: 2, // WRONG
      },
    ];

    const offerings = boardRowsToOfferingRows(rowsWithBrokenWorkbookCounts, 14, {
      lowCreditCseTheoryConsecutive: false,
    });
    const byCode = new Map(offerings.map((o) => [o.courseCode, o.classesPerWeek]));
    expect(byCode.get("CSE-2101")).toBe(2);
    expect(byCode.get("CSE-1101")).toBe(1);
    expect(byCode.get("CSE-4267")).toBe(2);
    expect(byCode.get("EEE-1222")).toBe(1);
    expect(byCode.get("CSE-2102")).toBe(2);
    expect(byCode.get("CSE-4116")).toBe(3);
  });

  it("guarantees strict idempotency on repeated saves across eligibility, courses, sections, and settings with clean reset", async () => {
    const sampleRows: DistributionBoardRow[] = [
      {
        id: "row-1",
        batch: "66",
        section: "A",
        sectionKey: "66-A",
        courseCode: "CSE-2101",
        courseTitle: "Data Structures",
        credit: 3.0,
        conductingDept: "CSE",
        teacherRaw: "EBH",
        teacherAcronyms: ["EBH"],
        isService: false,
        students: 45,
        classesPerWeek: 2,
      },
    ];

    // Save 1
    const firstExisting = await fetchEligibilityRecords(true);
    const first = await saveMatrixAndSyncEligibility(
      { sourceName: "Spring 2027", rows: sampleRows },
      firstExisting,
      true,
    );
    expect(first.snapshot.rowCount).toBe(1);
    expect(first.resolution.upsertedCount).toBe(1);

    // Save 2 (identical state) -> zero duplicates, zero new writes
    const secondExisting = await fetchEligibilityRecords(true);
    const second = await saveMatrixAndSyncEligibility(
      { id: first.snapshot.id, sourceName: "Spring 2027", rows: sampleRows },
      secondExisting,
      true,
    );
    expect(second.snapshot.rowCount).toBe(1);
    expect(second.resolution.upsertedCount).toBe(0);
    expect(second.resolution.mergedCount).toBe(0);
    expect(second.resolution.alreadySavedCount).toBe(1);

    const afterElig = await fetchEligibilityRecords(true);
    expect(afterElig).toHaveLength(1);

    // Clean reset wipes both board snapshot and stale eligibility records
    await resetCourseMatrixAndEligibility(true);
    expect(await fetchDistributionBoardSnapshot(true)).toBeNull();
    expect(await fetchEligibilityRecords(true)).toHaveLength(0);

    // Idempotent course upsert by code (calling twice yields 1 record, zero duplicates)
    const beforeCourses = (await fetchCatalogCourses(true)).courses;
    await upsertCatalogCourseByCode(
      {
        code: "CSE-4267",
        title: "Machine Learning",
        dept_code: "CSE",
        credit: 2.0,
        class_type: "theory",
        is_service: false,
        is_physics_lab: false,
        default_weekly_sessions: 2,
        theory_slot_mode: "consecutive_pair",
        is_active: true,
        notes: null,
      },
      true,
    );
    await upsertCatalogCourseByCode(
      {
        code: "CSE-4267",
        title: "Machine Learning",
        dept_code: "CSE",
        credit: 2.0,
        class_type: "theory",
        is_service: false,
        is_physics_lab: false,
        default_weekly_sessions: 2,
        theory_slot_mode: "consecutive_pair",
        is_active: true,
        notes: null,
      },
      true,
    );
    const afterCourses = (await fetchCatalogCourses(true)).courses;
    expect(
      afterCourses.filter((c) => c.code.toUpperCase() === "CSE-4267"),
    ).toHaveLength(1);
    expect(afterCourses.length).toBeLessThanOrEqual(beforeCourses.length + 1);

    // Idempotent routine harvest for courses & sections
    const mockRoutine: RoutineRow[] = [
      {
        id: "rt-1",
        day: "Sunday",
        time_start: "08:50:00",
        time_end: "10:05:00",
        subject: "Unique Seed Test Course",
        subject_code: "CSE-8881",
        teacher_name: "EBH",
        teacher_code: "EBH",
        room: "RAB-302",
        batch: "70",
        section: "Z",
        semester: 1,
        is_active: true,
        is_service: false,
      },
    ];
    const seedCourse1 = await seedCoursesFromActiveRoutine(
      mockRoutine,
      (await fetchCatalogCourses(true)).courses,
      true,
    );
    const seedCourse2 = await seedCoursesFromActiveRoutine(
      mockRoutine,
      [], // Even if caller passes stale empty list!
      true,
    );
    expect(seedCourse1.insertedCount).toBe(1);
    expect(seedCourse2.insertedCount).toBe(0);

    const seedSec1 = await seedSectionsFromActiveRoutine(
      mockRoutine,
      (await fetchSectionPolicies(true)).sections,
      true,
    );
    const seedSec2 = await seedSectionsFromActiveRoutine(mockRoutine, [], true);
    expect(seedSec1.insertedCount).toBe(1);
    expect(seedSec2.insertedCount).toBe(0);

    // Idempotent settings save
    const s0 = await fetchTimetableSettings(true);
    const s1 = await saveTimetableSettings(
      { ...s0, semester_label: "Spring 2027" },
      true,
    );
    const s2 = await saveTimetableSettings(s1, true);
    expect(s2.semester_label).toBe("Spring 2027");
    expect(s2.id).toBe(1);
  });

  it("stops the elapsed timer and surfaces clear pre-solve validation failure status in SolverExecutionConduit", () => {
    const store = useRoutineOperationsStore.getState();
    store.startSubmitting();
    expect(useRoutineOperationsStore.getState().startedAtMs).not.toBeNull();

    store.failSolve("validation", "Pre-solve validation failed.", {
      outcome: "INPUT_ERROR",
      summary: "1 pre-solve blocker found.",
      conflicts: [],
    });

    const failedState = useRoutineOperationsStore.getState();
    expect(failedState.solverPhase).toBe("error");
    expect(failedState.activeJobState).toBe("failed");
    expect(failedState.startedAtMs).toBeNull();

    const frozenElapsed = failedState.elapsedMs;
    failedState.tickElapsed();
    expect(useRoutineOperationsStore.getState().elapsedMs).toBe(frozenElapsed);

    render(
      <SolverExecutionConduit
        activeStageIdx={1}
        isBusy={false}
        isDone={false}
        isError={true}
        outcome="INPUT_ERROR"
        elapsedText="00:00"
      />,
    );

    expect(screen.getByTestId("solver-error-status-badge").textContent).toContain(
      "Pre-Solve Validation Failed",
    );
    expect(screen.getByTestId("solver-elapsed-pill").textContent).toContain(
      "Stopped · 00:00",
    );

    const stageNodes = screen.getAllByRole("listitem");
    expect(stageNodes[0]?.getAttribute("data-state")).toBe("completed");
    expect(stageNodes[1]?.getAttribute("data-state")).toBe("failed");
    expect(stageNodes[2]?.getAttribute("data-state")).toBe("pending");
  });

  it("renders guarded Reset All confirmation on ManageCourseEligibilityPage and clears both matrix and eligibility", async () => {
    await saveMatrixAndSyncEligibility(
      {
        sourceName: "Old Test Sheet",
        rows: [
          {
            id: "old-1",
            batch: "65",
            section: "A",
            sectionKey: "65-A",
            courseCode: "CSE-1101",
            courseTitle: "Intro",
            credit: 2,
            conductingDept: "CSE",
            teacherRaw: "EBH",
            teacherAcronyms: ["EBH"],
            isService: false,
            students: 40,
            classesPerWeek: 1,
          },
        ],
      },
      [],
      true,
    );

    const qc = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter>
          <ManageCourseEligibilityPage />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    const resetBtn = await screen.findByTestId(
      "reset-matrix-and-eligibility-button",
    );
    fireEvent.click(resetBtn);

    const confirmBtn = await screen.findByRole("button", {
      name: /Reset Matrix & Eligibility/i,
    });
    fireEvent.click(confirmBtn);

    await waitFor(async () => {
      expect(await fetchDistributionBoardSnapshot(true)).toBeNull();
      expect(await fetchEligibilityRecords(true)).toHaveLength(0);
    });

    await clearDistributionBoardSnapshot(true);
  });

  it("renders live daytime room exhaustion telemetry in SolverExecutionConduit and 100% daytime scorecard in SolverDiagnosticsPanel", () => {
    const conduit = render(
      <SolverExecutionConduit
        activeStageIdx={2}
        isBusy={true}
        isDone={false}
        isError={false}
        elapsedText="01:12"
        progress={0.68}
        timeLimitS={240}
        progressDetail={{
          phase: "phase1_daytime_exhaustion",
          label: "Phase 1 · 100% daytime rooms filled (13 online = floor)",
          online_floor: 13,
          online_current: 13,
          daytime_utilization_pct: 100.0,
        }}
      />,
    );

    expect(conduit.container.querySelector('[data-testid="solver-elapsed-pill"]')?.textContent).toContain(
      "Elapsed 01:12 / 4m",
    );
    expect(conduit.container.querySelector('[data-testid="solver-live-telemetry"]')?.textContent).toContain(
      "Phase 1 · 100% daytime rooms filled",
    );
    expect(conduit.container.querySelector('[data-testid="solver-live-utilization-badge"]')?.textContent).toContain(
      "Daytime rooms 100.0%",
    );
    expect(conduit.container.querySelector('[data-testid="solver-live-online-badge"]')?.textContent).toContain(
      "Online P8: 13 (floor 13)",
    );
    conduit.unmount();

    const qc = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    const panel = render(
      <QueryClientProvider client={qc}>
        <MemoryRouter>
          <SolverDiagnosticsPanel
            diagnostics={{
              outcome: "FEASIBLE",
              raw_status: "FEASIBLE",
              termination_reason: "feasible",
              proven_infeasible: false,
              conflicts: [],
              soft_metrics: {
                online_last_resort: {
                  online_sessions: 13,
                  theoretical_min_online: 13,
                  excess_online_above_theoretical_min: 0,
                  unused_daytime_cse_room_slots: 0,
                },
                section_daily_classes: {
                  min_active_observed: 2,
                  max_observed: 5,
                  target_min: 2,
                  target_max: 5,
                  hard_cap: 6,
                  days_below_target_min: 0,
                  days_at_worst_case_six: 0,
                  edge_anchored_pct: 94.5,
                },
              },
            }}
          />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    expect(panel.container.querySelector('[data-testid="scorecard-online-last-resort"]')?.textContent).toContain(
      "13 online (floor 13)",
    );
    expect(panel.container.querySelector('[data-testid="scorecard-online-last-resort"]')?.textContent).toContain(
      "100% daytime full",
    );
    expect(panel.container.querySelector('[data-testid="soft-optimization-scorecard"]')?.textContent).toContain(
      "94.5% L/R",
    );
    panel.unmount();
  });
});
