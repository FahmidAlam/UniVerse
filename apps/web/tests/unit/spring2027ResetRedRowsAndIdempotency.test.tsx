import { readFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  clearDistributionBoardSnapshot,
  fetchDistributionBoardSnapshot,
  saveDistributionBoardSnapshot,
} from "@/features/admin/services/courseAssignmentsService";
import {
  parseDistributionXlsxBytes,
  type DistributionBoardRow,
} from "@/features/routine/services/workbookCourseScanner";
import {
  isRedRgbHex,
  parseWorkbookStyleFlags,
  parseWorksheetRows,
} from "@/features/routine/services/workbookFacultyScanner";
import { SolverExecutionConduit } from "@/features/routine/components/SolverExecutionConduit";
import { SolverDiagnosticsPanel } from "@/features/routine/components/SolverDiagnosticsPanel";
import { useRoutineOperationsStore } from "@/features/routine/store/routineOperationsStore";
import { ManageCourseAssignmentsPage } from "@/features/admin/pages/ManageCourseAssignmentsPage";
import type { RoutineRow } from "@/features/routine/types";

vi.mock("@/features/auth/AuthProvider", () => ({
  useAuth: () => ({ isDevPreview: true }),
}));

const SPRING_2027_XLSX_PATH = resolve(
  __dirname,
  "../../../../workbook/new/Main_Distribution_Spring_2027_updated.xlsx",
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
    await clearDistributionBoardSnapshot(true);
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
            <c r="I6" s="0" t="inlineStr"><is><t>AO</t></is></c>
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

  it("numbers empty <font/> and <fill/> entries, so black text is never read as red", () => {
    const red = '<color rgb="FFFF0000"/>';
    const flags = parseWorkbookStyleFlags(`
      <fonts count="3"><font/><font><color theme="1"/></font><font>${red}</font></fonts>
      <fills count="2"><fill/><fill><patternFill patternType="solid"><fgColor rgb="FFFF0000"/></patternFill></fill></fills>
      <cellXfs count="4">
        <xf fontId="0" fillId="0"/><xf fontId="1" fillId="0"/><xf fontId="2" fillId="0"/><xf fontId="1" fillId="1"/>
      </cellXfs>`);
    expect([...flags.keys()]).toEqual([2, 3]);
    expect(flags.get(2)).toEqual({ redFill: false, redFont: true, strike: false });
    expect(flags.get(3)).toEqual({ redFill: true, redFont: false, strike: false });
  });

  it("reads the real Spring 2027 workbook: every row except projects, with other departments marked", async () => {
    if (!existsSync(SPRING_2027_XLSX_PATH)) return;
    const bytes = new Uint8Array(readFileSync(SPRING_2027_XLSX_PATH));

    const { rows: boardRows, withoutCode } = await parseDistributionXlsxBytes(bytes);
    const acronyms = new Set(boardRows.flatMap((r) => r.teacherAcronyms));
    expect(acronyms.has("EBH")).toBe(true);
    expect(acronyms.has("MRI")).toBe(true);
    const courseCodes = new Set(boardRows.map((r) => r.courseCode));
    for (const code of ["CSE-4267", "EEE-1222", "PHY-1272"]) expect(courseCodes.has(code)).toBe(true);
    // One row names a course and a teacher but no code: it is reported, not guessed.
    expect(withoutCode).toHaveLength(1);
    expect(boardRows).toHaveLength(484);
    const service = boardRows.filter((r) => r.isService && r.batch);
    expect(new Set(service.map((r) => r.batch))).toEqual(
      new Set(["BuA", "CE", "EEE", "ENG", "THM"]),
    );
    expect(boardRows.some((r) => r.courseCode === "CSE-3240")).toBe(false);
    expect(boardRows.some((r) => r.courseCode === "CSE-4140")).toBe(false);
    expect(boardRows.some((r) => r.courseCode === "CSE-4240")).toBe(false);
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

  it("asks before clearing the saved Course Assignments", async () => {
    await saveDistributionBoardSnapshot(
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
      true,
    );

    const qc = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter>
          <ManageCourseAssignmentsPage />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    fireEvent.click(await screen.findByRole("button", { name: "Clear" }));
    expect(await fetchDistributionBoardSnapshot(true)).not.toBeNull();
    fireEvent.click(await screen.findByRole("button", { name: "Clear Assignments" }));

    await waitFor(async () => {
      expect(await fetchDistributionBoardSnapshot(true)).toBeNull();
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
