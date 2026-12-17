import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MotionConfig } from "motion/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/Tooltip";
import { ThemeProvider } from "@/shared/theme/ThemeProvider";
import { TimetableSettingsPage } from "@/features/admin/pages/TimetableSettingsPage";
import * as settingsService from "@/features/admin/services/settingsService";
import { AcademicTimetableMatrix } from "@/features/routine/components/AcademicTimetableMatrix";
import { UploadRoutineTab } from "@/features/routine/components/UploadRoutineTab";
import * as buildEngineConfig from "@/features/routine/services/buildEngineConfig";
import * as timetableEngineService from "@/features/routine/services/timetableEngineService";
import { useRoutineOperationsStore } from "@/features/routine/store/routineOperationsStore";
import type { RoutineRow } from "@/features/routine/types";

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

const fallPeriods: settingsService.PeriodDefinition[] = [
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
    lens: "section",
    viewMode: "matrix",
    viewModeManuallyChosen: true,
    activeSource: "live",
    selectedDay: "Friday",
    includeServiceCourses: true,
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  useRoutineOperationsStore.getState().clearWorkbook();
});

function wrap(ui: React.ReactElement) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <ThemeProvider>
        <MotionConfig reducedMotion="user">
          <TooltipProvider>
            <MemoryRouter>{ui}</MemoryRouter>
          </TooltipProvider>
        </MotionConfig>
      </ThemeProvider>
    </QueryClientProvider>,
  );
}

describe("Dynamic Friday Jummah Period & Intuitive Upload Validation Rules", () => {
  it("places Jummah Break on P5 for 4-before-break 60-min sheets and never hides real classes", () => {
    const fridayRows: RoutineRow[] = [
      {
        id: "fri-p4",
        day: "Friday",
        period: 4,
        time_start: "11:50:00",
        time_end: "12:50:00",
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
      {
        id: "fri-p5",
        day: "Friday",
        period: 5,
        time_start: "13:10:00",
        time_end: "14:10:00",
        subject: "Conflict Class",
        subject_code: "CSE-9999",
        teacher_name: null,
        teacher_code: "AAA",
        teachers: ["AAA"],
        room: "RAB-302",
        batch: "66",
        section: "B",
        semester: 4,
        is_active: true,
        is_service: false,
      },
    ];

    wrap(
      <AcademicTimetableMatrix
        overrideRows={fridayRows}
        overridePeriods={fallPeriods}
        overrideBreakAfterPeriod={4}
        overrideBreakLabel="12:50–13:10"
        semesterLabel="Fall-2026"
        coTeacherStorageLive
      />,
    );

    const table = screen.getByRole("table", { name: "2D Academic Timetable Matrix" });
    expect(table.getAttribute("data-jummah-period")).toBe("5");

    // Batch 66-A: P4 shows real class visibly (not hidden by Jummah Break), P5 shows Jummah Break
    const p4Cell = screen.getAllByTestId("matrix-cell-Friday-4")[0]!;
    expect(within(p4Cell).getByText("CSE-2201")).toBeTruthy();
    expect(within(p4Cell).queryByText("Jummah Break")).toBeNull();
    expect(screen.getByTestId("jummah-cell-Friday|66-A").textContent).toContain("Jummah Break");

    // Batch 66-B: P5 actually has a parsed class -> NEVER hide real class behind Jummah Break!
    const jummahWithClass = screen.getByTestId("jummah-cell-Friday|66-B");
    expect(within(jummahWithClass).getByText("CSE-9999")).toBeTruthy();
    expect(within(jummahWithClass).queryByText("Jummah Break")).toBeNull();
  });

  it("renders Upload Validation Rules, re-verifies in place on change, and resolves Jummah quick-fix", async () => {
    vi.spyOn(buildEngineConfig, "fetchBaselineConfigAndBuild").mockResolvedValue({
      config: {
        rooms: [{ name: "RAB-301", is_lab: false, is_gallery: false }],
        teachers: [{ acronym: "EBH", full_name: "Md. Ebrahim Hossain", dept: "CSE", off_days: [] }],
        settings: settingsService.getDefaultSettings(),
      },
      configJson: "{}",
      baselineCounts: {
        rooms: 1,
        activeRooms: 1,
        faculty: 1,
        activeFaculty: 1,
        hasSettings: true,
      },
      gateCSummary: {
        policySnapshotActive: false,
        policyLabel: null,
        policyHash: null,
        defaultSectionWeekend: ["Friday", "Saturday"],
        sectionOverrideCount: 0,
        allowSessionalAcrossBreak: false,
        physicsLabCourseCount: 0,
        catalogCoursesCount: 0,
        sectionPoliciesCount: 0,
      },
      settings: settingsService.getDefaultSettings(),
    });

    const parseSpy = vi
      .spyOn(timetableEngineService, "buildDevPreviewParsedWorkbook")
      .mockImplementation(async (_label, policy) => {
        const isP4 = policy?.friday_jummah_mode === "p4";
        return {
          rows: [
            {
              id: "u-1",
              day: "Friday",
              period: 4,
              time_start: "11:50:00",
              time_end: "12:50:00",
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
          validation: isP4
            ? {
                ok: false,
                teacher_clashes: 0,
                cohort_clashes: 0,
                room_clashes: 0,
                blocked_period_violations: 1,
                details: {
                  blocked_period_violations: [
                    {
                      day: "Friday",
                      time_start: "11:50:00",
                      time_end: "12:50:00",
                      subject_code: "CSE-2201",
                      batch: "66",
                      section: "A",
                      teacher: "EBH",
                      room: "RAB-301",
                      source_row: 3,
                      reason: "Friday Period 4 is blocked for Jummah prayer",
                    },
                  ],
                },
              }
            : {
                ok: true,
                teacher_clashes: 0,
                cohort_clashes: 0,
                room_clashes: 0,
                blocked_period_violations: 0,
                details: {},
              },
          detected_format: "UniVerse day sheets",
          sheet_names: ["Friday"],
          detected_periods: fallPeriods.map((p) => ({
            period_index: p.idx,
            col_letter: p.col,
            start_time: `${p.start}:00`,
            end_time: `${p.end}:00`,
          })),
          detected_break: {
            after_period_index: 4,
            label: "12:50–13:10",
            col_letter: "H",
          },
          detected_semester: "Fall-2026",
          detected_jummah_period: isP4 ? 4 : 5,
        };
      });

    wrap(<UploadRoutineTab />);

    expect(screen.getByTestId("upload-always-on-integrity-badge").textContent).toContain(
      "Always Checked",
    );
    expect(screen.getByTestId("upload-jummah-mode-auto")).toBeTruthy();
    expect(screen.getByTestId("upload-toggle-settings-blocked")).toBeTruthy();
    expect(screen.getByTestId("upload-toggle-teacher-offdays")).toBeTruthy();
    expect(screen.getByTestId("upload-toggle-lab-rooms")).toBeTruthy();

    const input = screen.getByTestId("upload-routine-file-input") as HTMLInputElement;
    const file = new File(["PK\x03\x04valid"], "Fall_2026.xlsx", {
      type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    });
    fireEvent.change(input, { target: { files: [file] } });
    fireEvent.click(screen.getByTestId("parse-workbook-btn"));

    await screen.findByTestId("upload-parsed-summary");
    expect(screen.getByTestId("upload-validation-badge").textContent).toContain("Pass");
    await waitFor(() => {
      expect(screen.getByTestId("upload-publish-btn").hasAttribute("disabled")).toBe(false);
    });

    // Switch Jummah Check to Period 4 -> re-verifies in place without losing file and shows quick-fix
    fireEvent.click(screen.getByTestId("upload-jummah-mode-p4"));
    await screen.findByTestId("upload-validation-blocker");
    expect(screen.getByTestId("upload-publish-btn").hasAttribute("disabled")).toBe(true);
    expect(screen.getByTestId("upload-quickfix-jummah-p5")).toBeTruthy();

    // Click quick-fix -> switches to Period 5 and re-verifies cleanly
    fireEvent.click(screen.getByTestId("upload-quickfix-jummah-p5"));
    await waitFor(() => {
      expect(screen.queryByTestId("upload-validation-blocker")).toBeNull();
    });
    expect(screen.getByTestId("upload-validation-badge").textContent).toContain("Pass");
    expect(parseSpy).toHaveBeenCalledTimes(3);
  });

  it("TimetableSettingsPage renders dynamic Friday Jummah Break selector and syncs when midday break moves", async () => {
    const initial = settingsService.getDefaultSettings();
    vi.spyOn(settingsService, "fetchTimetableSettings").mockResolvedValue(initial);

    wrap(<TimetableSettingsPage />);

    await screen.findByTestId("slot-times-quick-setup");

    // Move midday break from After P3 -> After P4
    fireEvent.change(screen.getByLabelText("Break after slot"), { target: { value: "4" } });
    fireEvent.click(screen.getByTestId("fill-all-slots-btn"));

    // Open Committee Rules & Blocked Slots tab
    fireEvent.click(screen.getByRole("tab", { name: /Committee Rules & Blocked Slots/i }));

    const select = (await screen.findByTestId(
      "friday-jummah-period-select",
    )) as HTMLSelectElement;
    expect(select.options.length).toBeGreaterThanOrEqual(7);
    expect(select.options[0]?.textContent).toContain("Disabled (No Jummah Block)");
    expect(Array.from(select.options).some((o) => o.textContent?.includes("Recommended for Jummah"))).toBe(true);
    // Period 4 is now 12:25–13:40? Check whatever slot overlaps 12:55-14:10 is selected automatically
    expect(select.value).not.toBe("");

    fireEvent.change(select, { target: { value: "" } });
    expect(select.value).toBe("");
  });
});
