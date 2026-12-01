import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MotionConfig } from "motion/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/Tooltip";
import { ManageCourseEligibilityPage } from "@/features/admin/pages/ManageCourseEligibilityPage";
import { countR7Advisories } from "@/features/admin/services/adminDashboardService";
import {
  ensureSolverSafePeriods,
  getDefaultSettings,
  setRegularSlotCount,
  toSettingsUpsertPayload,
  type PeriodDefinition,
} from "@/features/admin/services/settingsService";
import { AcademicTimetableMatrix } from "@/features/routine/components/AcademicTimetableMatrix";
import { CommitteeDaySheetView } from "@/features/routine/components/CommitteeDaySheetView";
import { DistributionStudioTab } from "@/features/routine/components/DistributionStudioTab";
import { RoutineSlotForm } from "@/features/routine/components/RoutineSlotForm";
import { SolverDiagnosticsPanel } from "@/features/routine/components/SolverDiagnosticsPanel";
import { UploadRoutineTab } from "@/features/routine/components/UploadRoutineTab";
import { assembleEngineConfigFromRecords } from "@/features/routine/services/buildEngineConfig";
import { buildCourseDistributionXlsx } from "@/features/routine/services/distributionXlsxBuilder";
import { detectRoutineClashes } from "@/features/routine/services/routineService";
import * as timetableEngineService from "@/features/routine/services/timetableEngineService";
import { buildStorageWorkbookPath } from "@/features/routine/services/timetableEngineService";
import { scanTeachersFromXlsxBytes } from "@/features/routine/services/workbookFacultyScanner";
import { useDistributionDraftStore } from "@/features/routine/store/distributionDraftStore";
import { useRoutineOperationsStore } from "@/features/routine/store/routineOperationsStore";
import type { RoutineRow, SolverOutcomeDiagnostics } from "@/features/routine/types";
import { ThemeProvider } from "@/shared/theme/ThemeProvider";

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

const fallPeriods: PeriodDefinition[] = [
  { idx: 1, col: "D", start: "08:50", end: "09:50", label: "08:50-09:50" },
  { idx: 2, col: "E", start: "09:50", end: "10:50", label: "09:50-10:50" },
  { idx: 3, col: "F", start: "10:50", end: "11:50", label: "10:50-11:50" },
  { idx: 4, col: "G", start: "11:50", end: "12:50", label: "11:50-12:50" },
  { idx: 5, col: "I", start: "13:10", end: "14:10", label: "13:10-14:10" },
  { idx: 6, col: "J", start: "14:10", end: "15:10", label: "14:10-15:10" },
  { idx: 7, col: "K", start: "15:10", end: "16:10", label: "15:10-16:10" },
];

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
  useRoutineOperationsStore.setState({
    generateInputMode: "upload",
    lens: "section",
    viewMode: "matrix",
    viewModeManuallyChosen: true,
    activeSource: "live",
    selectedDay: "Sunday",
    includeServiceCourses: true,
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  useRoutineOperationsStore.getState().clearWorkbook();
});

function wrap(ui: React.ReactElement, initialEntries: string[] = ["/"]) {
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

describe("UniVerse E2E Regression & Integrity Fixes", () => {
  it("excludes eligibility rows belonging to inactive/deleted faculty in assembleEngineConfigFromRecords()", () => {
    const assembled = assembleEngineConfigFromRecords({
      rooms: [
        {
          id: "r1",
          name: "R-101",
          building: "RAB",
          is_lab: false,
          is_gallery: false,
          capacity: 50,
          is_active: true,
          dept: "CSE",
        },
      ],
      faculty: [
        {
          id: "f1",
          acronym: "ACT",
          full_name: "Active Faculty",
          dept: "CSE",
          designation: "Lecturer",
          off_days: ["Friday", "Saturday"],
          is_active: true,
          courses: [],
        },
        {
          id: "f2",
          acronym: "INA",
          full_name: "Inactive Faculty",
          dept: "CSE",
          designation: "Lecturer",
          off_days: ["Friday", "Saturday"],
          is_active: false,
          courses: [],
        },
      ],
      eligibility: [
        {
          id: "e1",
          acronym: "ACT",
          course_code: "CSE-1101",
          is_eligible: true,
          priority: 1,
          preferred_sections: [],
          section_constraint_mode: "none",
          created_at: "",
          updated_at: "",
        },
        {
          id: "e2",
          acronym: "INA",
          course_code: "CSE-1103",
          is_eligible: true,
          priority: 1,
          preferred_sections: [],
          section_constraint_mode: "none",
          created_at: "",
          updated_at: "",
        },
      ],
      settings: getDefaultSettings(),
      hasSettings: true,
    });

    expect(assembled.config.eligibility.map((e) => e.acronym)).toEqual(["ACT"]);
  });

  it("preserves 4-before-break col G (break_col H) on save and prunes removed P7 from blocked_periods", () => {
    const periods = ensureSolverSafePeriods(fallPeriods);
    expect(periods.map((p) => p.col)).toEqual(["D", "E", "F", "G", "I", "J", "K"]);

    const base = {
      ...getDefaultSettings(),
      periods: fallPeriods,
      friday_jummah_period: 5,
      friday_no_p4: false,
      blocked_periods: { Friday: [5], Tuesday: [7] },
    };
    const payload = toSettingsUpsertPayload(base);
    expect(payload.periods.find((p) => p.idx === 4)?.col).toBe("G");
    expect(payload.periods.find((p) => p.idx === 5)?.col).toBe("I");

    const sixSlots = setRegularSlotCount(base, 6);
    expect(sixSlots.blocked_periods.Tuesday).toBeUndefined();
    expect(sixSlots.blocked_periods.Friday).toEqual([5]);
  });

  it("sanitizes storage workbook paths and splits slash-separated scalar co-teachers in clash detection", () => {
    const clean = buildStorageWorkbookPath("Summer'26 / Draft .. v1");
    expect(clean).toMatch(/^CSE_Routine_Summer_26_Draft_v1_\d+\.xlsx$/);
    expect(clean).not.toContain("..");
    expect(clean).not.toContain("/");

    const existing: RoutineRow[] = [
      {
        id: "r1",
        day: "Sunday",
        period: 1,
        time_start: "08:50:00",
        time_end: "10:05:00",
        subject: "DS",
        subject_code: "CSE-2101",
        teacher_name: null,
        teacher_code: "MFR/FK",
        room: "R-101",
        batch: "66",
        section: "A",
        semester: 3,
        is_active: true,
        is_service: false,
      },
    ];
    const clashes = detectRoutineClashes(
      {
        day: "Sunday",
        time_start: "09:00:00",
        time_end: "10:00:00",
        teacher_code: "FK",
        room: "R-202",
        batch: "65",
        section: "A",
      },
      existing,
    );
    expect(clashes.some((c) => c.type === "teacher")).toBe(true);
  });

  it("normalizes codes/sections in distribution xlsx export and skips footer-only teacher rows", async () => {
    const bytes = buildCourseDistributionXlsx([
      {
        id: "1",
        batch: "66",
        section: "B + C",
        isService: false,
        courseCode: "cse 2101",
        courseTitle: "Algorithms",
        credit: 3,
        prerequisite: "",
        conductingDept: "CSE",
        students: 65,
        teacher: "TBA",
        totalClasses: 28,
        classDuration: 1.5,
        classesPerWeek: 2,
      },
      {
        id: "2",
        batch: "",
        section: "",
        courseCode: "",
        courseTitle: "",
        credit: null,
        prerequisite: "",
        conductingDept: "",
        students: null,
        teacher: "FOOTER_TOTAL",
        totalClasses: null,
        classDuration: null,
        classesPerWeek: null,
      },
    ]);

    const teachers = await scanTeachersFromXlsxBytes(bytes);
    expect(teachers).toEqual([]);
  });

  it("aligns dashboard R7 advisory counts with Hybrid R7/R6 policy", () => {
    expect(
      countR7Advisories([
        { is_active: true, off_days: [], employment_type: "permanent" }, // Hybrid R7 ok
        { is_active: true, off_days: ["Friday"], employment_type: "permanent" }, // Hybrid R7 ok
        { is_active: true, off_days: ["Sun", "Mon", "Tue", "Wed", "Thu"], employment_type: "adjunct" }, // Adjunct R6 ok
        { is_active: true, off_days: ["Thu", "Fri", "Sat"], employment_type: "permanent", allow_three_off_days: true }, // Authorized 3
        { is_active: true, off_days: ["Thu", "Fri", "Sat"], employment_type: "permanent", allow_three_off_days: false }, // Advisory!
        { is_active: false, off_days: [], employment_type: "permanent" }, // Inactive ignored
      ]),
    ).toBe(1);
  });

  it("clears transient solve state when switching generateInputMode", () => {
    const store = useRoutineOperationsStore.getState();
    useRoutineOperationsStore.setState({
      generateInputMode: "upload",
      solverPhase: "failed",
      errorMessage: "Stale upload error",
      solverDiagnostics: {
        outcome: "INFEASIBLE",
        raw_status: "INFEASIBLE",
        termination_reason: "infeasible",
        proven_infeasible: true,
        conflicts: [],
      },
    });
    store.setGenerateInputMode("sheet");
    const next = useRoutineOperationsStore.getState();
    expect(next.generateInputMode).toBe("sheet");
    expect(next.solverPhase).toBe("idle");
    expect(next.errorMessage).toBeNull();
    expect(next.solverDiagnostics).toBeNull();
  });

  it("honors ?lens=section&batch=66&section=B in AcademicTimetableMatrix and containing-slot fallback in CommitteeDaySheetView", () => {
    const rows: RoutineRow[] = [
      {
        id: "r1",
        day: "Sunday",
        period: 99,
        time_start: "09:00:00",
        time_end: "09:45:00",
        subject: "Intro",
        subject_code: "CSE-1101",
        teacher_name: null,
        teacher_code: "EBH",
        room: "R-101",
        batch: "66",
        section: "B",
        semester: 1,
        is_active: true,
        is_service: false,
      },
    ];

    wrap(
      <AcademicTimetableMatrix
        overrideRows={rows}
        overridePeriods={fallPeriods}
        overrideBreakAfterPeriod={4}
        semesterLabel="Fall-2026"
      />,
      ["/?lens=section&batch=66&section=B"],
    );
    expect(screen.getByText("CSE-1101")).toBeTruthy();

    cleanup();
    wrap(
      <CommitteeDaySheetView
        allSourceRows={rows}
        filteredRows={rows}
        configuredPeriods={fallPeriods}
        breakBeforePeriodIdx={5}
        semesterLabel="Fall-2026"
        activeDay="Sunday"
        onSelectDay={vi.fn()}
        blockedPeriods={{}}
        onInspectSlot={vi.fn()}
        onQuickAdd={vi.fn()}
        canEdit={false}
      />,
    );
    expect(screen.getByText(/CSE-1101/)).toBeTruthy();
  });

  it("detects overlapping Friday Jummah window in RoutineSlotForm even when start time differs", () => {
    const settings = {
      ...getDefaultSettings(),
      periods: fallPeriods,
      friday_jummah_period: 5,
      friday_no_p4: false,
    };
    wrap(
      <RoutineSlotForm
        existingRows={[]}
        settings={settings}
        isSubmitting={false}
        submitLabel="Save Slot"
        onSubmit={vi.fn().mockResolvedValue(undefined)}
        onCancel={vi.fn()}
        initialValue={{
          day: "Friday",
          time_start: "13:30:00",
          time_end: "14:30:00",
          subject_code: "CSE-2101",
          subject: "DS",
          batch: "66",
          section: "A",
        }}
      />,
    );
    expect(screen.getByText(/Friday P5 Jummah Hard Block/i)).toBeTruthy();
    expect(screen.getByText(/reserved for Jummah prayer/i)).toBeTruthy();
  });

  it("resets resolvedEligibilityKeys when SolverDiagnosticsPanel receives a new diagnostics object", async () => {
    const makeDiag = (teacher: string): SolverOutcomeDiagnostics => ({
      outcome: "INPUT_ERROR",
      raw_status: "INPUT_ERROR",
      termination_reason: "input_validation_failed",
      proven_infeasible: true,
      conflicts: [
        {
          rule: "COURSE_ELIGIBILITY",
          severity: "blocker",
          conflict_kind: "not_in_allowlist",
          message: `${teacher} not allowlisted`,
          teacher,
          course_code: "CSE-3101",
        },
      ],
    });
    const qc = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    const { rerender } = render(
      <QueryClientProvider client={qc}>
        <ThemeProvider>
          <MemoryRouter>
            <SolverDiagnosticsPanel diagnostics={makeDiag("AAA")} />
          </MemoryRouter>
        </ThemeProvider>
      </QueryClientProvider>,
    );
    expect(screen.getByText(/Allow AAA for CSE-3101/)).toBeTruthy();
    rerender(
      <QueryClientProvider client={qc}>
        <ThemeProvider>
          <MemoryRouter>
            <SolverDiagnosticsPanel diagnostics={makeDiag("BBB")} />
          </MemoryRouter>
        </ThemeProvider>
      </QueryClientProvider>,
    );
    expect(screen.getByText(/Allow BBB for CSE-3101/)).toBeTruthy();
  });

  it("clears UploadRoutineTab candidate preview on failed re-parse and treats TBA properly in DistributionStudioTab", async () => {
    vi.spyOn(timetableEngineService, "buildDevPreviewParsedWorkbook")
      .mockResolvedValueOnce({
        rows: [
          {
            id: "u-1",
            day: "Sunday",
            period: 1,
            time_start: "08:50:00",
            time_end: "10:05:00",
            subject: "Algorithms",
            subject_code: "CSE-2201",
            teacher_name: null,
            teacher_code: "EBH",
            teachers: ["EBH"],
            room: "RAB-301",
            batch: "66",
            section: "A",
            semester: 4,
            is_active: true,
            is_service: false,
          },
        ],
        service_rows: [],
        warnings: [],
        stats: {
          meetings: 1,
          service_meetings: 0,
          total_meetings: 1,
          cohorts: 1,
          teachers: 1,
          days: 1,
          sheets_parsed: 1,
        },
        validation: {
          ok: true,
          teacher_clashes: 0,
          cohort_clashes: 0,
          room_clashes: 0,
          blocked_period_violations: 0,
          details: {},
        },
        detected_format: "UniVerse day sheets",
        sheet_names: ["Sunday"],
        detected_semester: "Summer-2026",
      })
      .mockRejectedValueOnce(new Error("Corrupted sheet XML"));

    wrap(<UploadRoutineTab />);
    const input = screen.getByTestId("upload-routine-file-input") as HTMLInputElement;
    const file = new File(["PK\x03\x04valid"], "Summer_2026.xlsx", {
      type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    });
    fireEvent.change(input, { target: { files: [file] } });
    fireEvent.click(screen.getByTestId("parse-workbook-btn"));
    await screen.findByTestId("upload-parsed-summary");

    // Second failed parse must clear previous ok candidate summary
    fireEvent.click(screen.getByTestId("upload-toggle-teacher-offdays"));
    await waitFor(() => {
      expect(screen.queryByTestId("upload-parsed-summary")).toBeNull();
    });

    cleanup();
    useDistributionDraftStore.getState().replaceRows([
      {
        id: "tba-row",
        batch: "66",
        section: "A",
        courseCode: "CSE-1101",
        courseTitle: "Intro",
        credit: 3,
        prerequisite: "",
        conductingDept: "CSE",
        students: 40,
        teacher: "TBA",
        totalClasses: 28,
        classDuration: 1.5,
        classesPerWeek: 2,
      },
    ]);
    wrap(<DistributionStudioTab onGenerateFromSheet={vi.fn()} />);
    expect(screen.getByRole("tab", { name: /Unknown Faculty\s*0/i })).toBeTruthy();
    expect(screen.getByRole("tab", { name: /Pending TBA\s*1/i })).toBeTruthy();
  });

  it("renders ManageCourseEligibilityPage without stray errors in faculty column", async () => {
    wrap(<ManageCourseEligibilityPage />, ["/?course=CSE-9999"]);
    await screen.findByTestId("eligibility-coverage-strip");
    expect(
      screen.queryByText(/Select at least one active section/i),
    ).toBeNull();
  });
});
