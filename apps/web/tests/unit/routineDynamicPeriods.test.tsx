import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CommandPalette } from "@/components/ui/CommandPalette";
import { TooltipProvider } from "@/components/ui/Tooltip";
import { AcademicTimetableMatrix } from "@/features/routine/components/AcademicTimetableMatrix";
import { CommitteeDaySheetView } from "@/features/routine/components/CommitteeDaySheetView";
import { UploadRoutineTab } from "@/features/routine/components/UploadRoutineTab";
import type { PeriodDefinition } from "@/features/admin/services/settingsService";
import type { RoutineRow } from "@/features/routine/types";
import * as timetableEngineService from "@/features/routine/services/timetableEngineService";
import { useRoutineOperationsStore } from "@/features/routine/store/routineOperationsStore";

vi.mock("@/features/auth/AuthProvider", () => ({
  useAuth: () => ({ isDevPreview: true }),
}));

const periods: PeriodDefinition[] = [
  ["D", "08:30", "09:30"],
  ["E", "09:30", "10:30"],
  ["F", "10:30", "11:30"],
  ["G", "11:30", "12:30"],
  ["I", "13:10", "14:10"],
  ["J", "14:10", "15:10"],
  ["K", "15:10", "16:10"],
].map(([col, start, end], index) => ({
  idx: index + 1,
  col,
  start,
  end,
  label: `${start}-${end}`,
}));

const rows: RoutineRow[] = periods.map((period) => ({
  id: `routine-${period.idx}`,
  day: "Sunday",
  time_start: `${period.start}:00`,
  time_end: `${period.end}:00`,
  subject: `Course ${period.idx}`,
  subject_code: `CSE-${1100 + period.idx}`,
  teacher_name: null,
  teacher_code: `T${period.idx}`,
  teachers: [`T${period.idx}`],
  room: `ROOM-${period.idx}`,
  batch: "66",
  section: "A",
  semester: 1,
  is_active: true,
  is_service: false,
  period: period.idx,
}));

function renderMatrix() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <MemoryRouter>
          <AcademicTimetableMatrix
            overrideRows={rows}
            overridePeriods={periods}
            overrideBreakAfterPeriod={4}
            overrideBreakLabel="12:30–13:10"
            semesterLabel="Fall-2026"
            coTeacherStorageLive={false}
          />
        </MemoryRouter>
      </TooltipProvider>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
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
    selectedDay: null,
    includeServiceCourses: true,
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  useRoutineOperationsStore.getState().clearWorkbook();
});

describe("rendered routine dynamic periods", () => {
  it("renders seven exact workbook periods and separates the fourth period from later slots", () => {
    renderMatrix();

    expect(screen.getAllByTestId(/^matrix-period-header-/)).toHaveLength(7);
    expect(
      screen.getAllByTestId(/^matrix-period-header-/).map((header) =>
        header.getAttribute("data-col-letter"),
      ),
    ).toEqual(["D", "E", "F", "G", "I", "J", "K"]);
    expect(screen.getByTestId("matrix-period-header-5").className).toContain(
      "border-l-[3px]",
    );

    const p3 = screen.getByTestId("matrix-cell-Sunday-3");
    const p4 = screen.getByTestId("matrix-cell-Sunday-4");
    expect(p3.getAttribute("data-slot-count")).toBe("1");
    expect(p4.getAttribute("data-slot-count")).toBe("1");
    expect(within(p3).getByText("CSE-1103")).toBeTruthy();
    expect(within(p4).getByText("CSE-1104")).toBeTruthy();
  });

  it("uses the supplied semester and break metadata on the committee day sheet", () => {
    render(
      <CommitteeDaySheetView
        allSourceRows={rows}
        filteredRows={rows}
        configuredPeriods={periods}
        breakBeforePeriodIdx={5}
        overrideBreakAfterPeriod={4}
        overrideBreakLabel="12:30–13:10"
        semesterLabel="Fall-2026"
        activeDay="Sunday"
        onSelectDay={vi.fn()}
        blockedPeriods={{}}
        onInspectSlot={vi.fn()}
        onQuickAdd={vi.fn()}
        canEdit={false}
      />,
    );

    expect(screen.getByTestId("committee-day-sheet-view").textContent).toContain(
      "Fall-2026",
    );
    expect(screen.getByTestId("committee-day-sheet-view").textContent).not.toContain(
      "Summer 2025",
    );
    expect(screen.getByTestId("committee-break-col").getAttribute("data-break-after")).toBe("4");
    expect(screen.getByTestId("committee-break-col").textContent).toContain(
      "12:30–13:10",
    );
  });

  it("shows no stale staged or gated pills for implemented command-palette routes", () => {
    render(
      <MemoryRouter>
        <CommandPalette open onOpenChange={vi.fn()} />
      </MemoryRouter>,
    );

    const paletteText = document.body.textContent ?? "";
    expect(paletteText).toContain("Courses");
    expect(paletteText).toContain("Batches & Sections");
    expect(paletteText).toContain("Committee Rules");
    expect(paletteText).not.toMatch(/\b(?:STAGED|GATED)\b/);
  });

  it("shows non-clash blocking counters and their workbook row details", async () => {
    vi.spyOn(
      timetableEngineService,
      "buildDevPreviewParsedWorkbook",
    ).mockResolvedValue({
      rows: [
        {
          ...rows[0]!,
          id: "upload-blocked-slot",
          day: "Friday",
          subject_code: "CSE-1101",
          teacher_code: "AAA",
          teachers: ["AAA"],
          room: "ROOM-1",
          batch: "66",
          section: "A",
          time_start: "11:50:00",
          time_end: "12:50:00",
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
        ok: false,
        teacher_clashes: 0,
        cohort_clashes: 0,
        room_clashes: 0,
        blocked_period_violations: 1,
        invalid_time_slots: 1,
        details: {
          blocked_period_violations: [
            {
              day: "Friday",
              time_start: "13:10:00",
              time_end: "14:10:00",
              subject_code: "CSE-1101",
              batch: "66",
              section: "A",
              teacher: "AAA",
              room: "ROOM-1",
              source_row: 12,
              reason: "Friday Jummah / blocked time window",
            },
          ],
          invalid_time_slots: [
            {
              day: "Friday",
              time_start: "not-a-time",
              time_end: "14:10:00",
              subject_code: "CSE-1201",
              batch: "66",
              section: "B",
              teacher: "BBB",
              room: "ROOM-2",
              source_row: 13,
              reason: "Invalid, reversed, or out-of-range time slot.",
            },
          ],
        },
      },
      detected_format: "UniVerse day sheets",
      sheet_names: ["Friday"],
      detected_periods: [],
      detected_break: null,
      detected_semester: "Fall-2026",
    });

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    render(
      <QueryClientProvider client={queryClient}>
        <TooltipProvider>
          <MemoryRouter>
            <UploadRoutineTab />
          </MemoryRouter>
        </TooltipProvider>
      </QueryClientProvider>,
    );

    const input = screen.getByTestId(
      "upload-routine-file-input",
    ) as HTMLInputElement;
    const file = new File(["routine"], "Friday_Routine.xlsx", {
      type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    });
    fireEvent.change(input, { target: { files: [file] } });
    fireEvent.click(screen.getByTestId("parse-workbook-btn"));

    await screen.findByTestId("upload-validation-blocker");
    expect(screen.getByTestId("upload-publish-btn").hasAttribute("disabled")).toBe(
      true,
    );
    expect(
      screen.getByTestId(
        "upload-blocking-counter-blocked_period_violations",
      ).textContent,
    ).toContain("Blocked Period Violations: 1");
    expect(
      screen.getByTestId("upload-blocking-counter-invalid_time_slots").textContent,
    ).toContain("Invalid Time Slots: 1");

    fireEvent.click(screen.getByTestId("upload-validation-details-toggle"));
    expect(
      screen.getByTestId(
        "upload-validation-row-blocked_period_violations-0-0",
      ).textContent,
    ).toContain("Excel row 12");
    expect(
      screen.getByTestId("upload-validation-row-invalid_time_slots-0-0")
        .textContent,
    ).toContain("CSE-1201");
  });
});
