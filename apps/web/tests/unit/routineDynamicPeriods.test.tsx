import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CommandPalette } from "@/components/ui/CommandPalette";
import { TooltipProvider } from "@/components/ui/Tooltip";
import { AcademicTimetableMatrix } from "@/features/routine/components/AcademicTimetableMatrix";
import { CommitteeDaySheetView } from "@/features/routine/components/CommitteeDaySheetView";
import type { PeriodDefinition } from "@/features/admin/services/settingsService";
import type { RoutineRow } from "@/features/routine/types";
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
    expect(paletteText).toContain("Workbench");
    expect(paletteText).not.toMatch(/\b(?:STAGED|GATED)\b/);
  });
});
