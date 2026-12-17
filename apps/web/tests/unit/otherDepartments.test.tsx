import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/Tooltip";
import { RoutineDistributionExplorer } from "@/features/admin/components/RoutineDistributionExplorer";
import { ManageFacultyPage } from "@/features/admin/pages/ManageFacultyPage";
import { getDevPreviewCounts } from "@/features/admin/services/adminDashboardService";
import {
  computeTeacherWeeklyLoad,
  fullWeeklyLoad,
  isOutsideOurRooms,
} from "@/features/admin/services/dashboardMetrics";
import * as boardService from "@/features/admin/services/courseAssignmentsService";
import { createFaculty } from "@/features/admin/services/facultyService";
import { toExtendedRoomWritePayload } from "@/features/admin/services/roomsService";
import { fixLinkFor } from "@/features/routine/services/conflictFixes";
import type { DistributionBoardSnapshot } from "@/features/admin/services/courseAssignmentsService";
import { otherDepartmentTeaching } from "@/features/routine/services/otherDepartments";
import {
  resolveBoardRowIsService,
  type DistributionBoardRow,
} from "@/features/routine/services/workbookCourseScanner";
import type { SolverConflictItem } from "@/features/routine/types";

vi.mock("@/features/auth/AuthProvider", () => ({
  useAuth: () => ({ status: "authenticated", isDevPreview: true, profile: null }),
}));

beforeEach(() => {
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

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

let next = 0;
const row = (over: Partial<DistributionBoardRow>): DistributionBoardRow => ({
  id: `r${next++}`,
  batch: "66",
  section: "A",
  sectionKey: "66-A",
  courseCode: "CSE-1101",
  courseTitle: "Course",
  credit: 3,
  conductingDept: "CSE",
  teacherRaw: "T1",
  teacherAcronyms: ["T1"],
  isService: false,
  students: null,
  classesPerWeek: 2,
  ...over,
});

const matrix = (teacher = "T1") => [
  row({ teacherAcronyms: [teacher] }),
  row({ teacherAcronyms: [teacher], courseCode: "GED-1122", batch: "69" }),
  row({ teacherAcronyms: [teacher], courseCode: "GED-1122", batch: "BuA", section: "", isService: true }),
  row({ teacherAcronyms: [teacher], courseCode: "CSE-1271", batch: "EEE", section: "WD", isService: true }),
];

const taught = (rows: DistributionBoardRow[]) =>
  otherDepartmentTeaching({ rows } as DistributionBoardSnapshot, null, []);

describe("what a teacher teaches for other departments", () => {
  it("counts weekly classes as the engine does and skips rows without a batch", () => {
    const found = taught([
      row({ batch: "EEE", section: "WD", isService: true, courseCode: "CSE-1271", credit: 2 }),
      row({ batch: "EEE", section: "WD", isService: true, courseCode: "CSE-1272", courseTitle: "Programming Lab", credit: 1 }),
      row({ batch: "", section: "", isService: true, courseCode: "ACM-2000", credit: 1.5 }),
    ]);
    expect(found.get("T1")!.courses.map((c) => [c.courseCode, c.classesPerWeek])).toEqual([
      ["CSE-1271", 1],
      ["CSE-1272", 1],
    ]);
  });

  it("names the department", () => {
    const found = taught([...matrix(), row({ teacherAcronyms: ["T2"] })]);
    expect([...found.keys()]).toEqual(["T1"]);
    const t1 = found.get("T1")!;
    expect(t1.courses.map((c) => `${c.courseCode} ${c.department} ${c.classesPerWeek}`)).toEqual([
      "GED-1122 BuA 2",
      "CSE-1271 EEE 2",
    ]);
  });

  it("never treats a retake or M.Sc. group as another department", () => {
    expect(resolveBoardRowIsService("Retake-DLD", "A", true)).toBe(false);
    expect(resolveBoardRowIsService("M.Sc", "A")).toBe(false);
    expect(resolveBoardRowIsService("BuA", "")).toBe(true);
  });
});

describe("weekly teaching load", () => {
  const ours = [
    { day: "Sunday", batch: "66", section: "A", subject: "Theory", room: "R1", teacher_code: "T1" },
    { day: "Monday", batch: "66", section: "A", subject: "Theory", room: "R1", teacher_code: "T1" },
    { day: "Monday", batch: "66", section: "B", subject: "Theory", room: "R2", teacher_code: "T2" },
  ];
  const faculty = [{ acronym: "T1" }, { acronym: "T2" }];

  it("adds the saved distribution's classes when the routine leaves them out", () => {
    const { teachers, departmentMean } = computeTeacherWeeklyLoad(
      ours,
      faculty,
      [],
      taught([...matrix(), row({ teacherAcronyms: ["ZZZ"], batch: "CE", isService: true })]),
    );
    const t1 = teachers.find((t) => t.code === "T1")!;
    expect(t1).toMatchObject({ totalClasses: 2, theoryCount: 2, otherClasses: 4, activeDays: 2 });
    expect(t1.otherDepartments).toEqual(["BuA", "EEE"]);
    expect(fullWeeklyLoad(t1)).toBe(6);
    expect(departmentMean).toBe(3.5);
    // Somebody who is neither in the routine nor on our faculty list is not added.
    expect(teachers.map((t) => t.code)).toEqual(["T1", "T2"]);
  });

  it("uses the routine's own classes when it has them, and never both", () => {
    const { teachers } = computeTeacherWeeklyLoad(
      [
        ...ours,
        { day: "Friday", batch: "CE", section: "WD", subject: "X", room: "External", teacher_code: "T1", is_service: true },
      ],
      faculty,
      [],
      taught(matrix()),
    );
    expect(teachers.find((t) => t.code === "T1")).toMatchObject({
      totalClasses: 2,
      otherClasses: 1,
      otherDepartments: ["CE"],
      activeDays: 2,
    });
  });

  it("shows them apart in the graph, with their departments", () => {
    render(
      <MemoryRouter>
        <RoutineDistributionExplorer data={getDevPreviewCounts()} />
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole("tab", { name: "By Teacher" }));
    expect(screen.getByText(/For other departments/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Filter teachers"), { target: { value: "SMD" } });
    const strip = screen.getByTestId("distribution-readout-strip").textContent!;
    expect(strip).toContain("8 Theory · 6 Lab · 4 for other departments (CE, EEE)");
    expect(strip).toContain("classes a week");
  });
});

describe("rooms set aside for other departments", () => {
  it("are not counted as ours", () => {
    const setAside = new Set(["OUT-1"]);
    expect(isOutsideOurRooms({ is_service: true, room: "out-1" }, setAside)).toBe(true);
    expect(isOutsideOurRooms({ is_service: true, room: "External" })).toBe(true);
    expect(isOutsideOurRooms({ is_service: true, room: "R-101" }, setAside)).toBe(false);
    expect(isOutsideOurRooms({ is_service: false, room: "OUT-1" }, setAside)).toBe(false);
  });

  it("can be a lab or a classroom", () => {
    const base = { name: "OUT-1", building: null, is_gallery: false, capacity: null, is_active: true, dept: null };
    const write = (is_lab: boolean) =>
      toExtendedRoomWritePayload({ ...base, is_lab, room_pool_role: "other" });
    expect(write(true)).toMatchObject({ is_lab: true, room_pool_role: "other" });
    expect(write(false)).toMatchObject({ is_lab: false, room_pool_role: "other" });
  });

  it("sends each message to the page that solves it", () => {
    const link = (code: string) =>
      fixLinkFor({ code, entity_type: "room", entity_id: "x", message: "" } as SolverConflictItem);
    expect(link("other_department_no_room").to).toBe("/admin/timetable/rooms");
    expect(link("other_department_classes_left_out").to).toContain("filter=other-departments");
  });
});

describe("Faculty page", () => {
  it("counts every section, tags the departments and lists the same sections in the details", async () => {
    const teacher = await createFaculty(
      {
        acronym: "T1",
        full_name: "Teacher One",
        designation: null,
        off_days: ["Friday", "Saturday"],
        is_active: true,
      },
      true,
    );
    vi.spyOn(boardService, "fetchDistributionBoardSnapshot").mockResolvedValue({
      id: "b",
      sourceName: "Distribution",
      sourceHash: null,
      sheetName: null,
      rowCount: 4,
      rows: matrix(teacher.acronym),
      resolvedAt: null,
      updatedAt: new Date().toISOString(),
    });
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <TooltipProvider>
          <MemoryRouter initialEntries={["/admin/timetable/faculty?filter=other-departments"]}>
            <ManageFacultyPage />
          </MemoryRouter>
        </TooltipProvider>
      </QueryClientProvider>,
    );
    const tag = await screen.findByTestId(`assignments-elsewhere-${teacher.acronym}`);
    expect(tag.textContent).toBe("2 for BuA, EEE");
    expect(screen.getByTestId(`section-assignments-${teacher.acronym}`).textContent).toBe("4");
    expect(screen.getByRole("tab", { name: "Other Departments (1)" })).toBeTruthy();

    fireEvent.click(tag);
    const list = await screen.findByTestId("faculty-section-assignments");
    await waitFor(() => {
      expect(within(list).getAllByTestId("faculty-section-assignment")).toHaveLength(4);
    });
    expect(within(list).getAllByRole("cell", { name: /^(BuA|EEE)$/ })).toHaveLength(2);
  });
});
