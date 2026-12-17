import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/Tooltip";
import { ManageCourseAssignmentsPage } from "@/features/admin/pages/ManageCourseAssignmentsPage";
import { ManageFacultyPage } from "@/features/admin/pages/ManageFacultyPage";
import * as batches from "@/features/admin/services/batchesService";
import {
  AssignmentsChangedError,
  boardRowsToOfferingRows,
  clearDistributionBoardSnapshot,
  fetchDistributionBoardSnapshot,
  saveDistributionBoardSnapshot,
} from "@/features/admin/services/courseAssignmentsService";
import * as courses from "@/features/admin/services/coursesService";
import * as faculty from "@/features/admin/services/facultyService";
import { buildCourseDistributionXlsx } from "@/features/routine/services/distributionXlsxBuilder";
import { parseDistributionBoardRowsFromText } from "@/features/routine/services/workbookCourseScanner";

vi.mock("@/features/auth/AuthProvider", () => ({
  useAuth: () => ({ status: "authenticated", isDevPreview: true, profile: null }),
}));

const HEADER =
  "Batch\tSection\tCourse Code\tCourse Title\tCredit\tPrerequisite\tConducting Dept\tNo. of Students\tTeacher";
const sheet = (...lines: string[]) => parseDistributionBoardRowsFromText([HEADER, ...lines].join("\n"));
const teacher = (acronym: string, over = {}) =>
  ({
    id: `f-${acronym}`,
    acronym,
    full_name: `Teacher ${acronym}`,
    dept: null,
    designation: null,
    off_days: ["Friday", "Saturday"],
    is_active: true,
    employment_type: "permanent",
    ...over,
  }) as faculty.TimetableFacultyRecord;

beforeEach(async () => {
  Element.prototype.scrollIntoView = vi.fn();
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
  await clearDistributionBoardSnapshot(true);
  vi.spyOn(faculty, "fetchFaculty").mockResolvedValue([
    teacher("T1", {
      employment_dept: "CSE",
      education_dept: "Physics",
      education_institution: "Some University",
    }),
    teacher("T2", { dept: "EEE" }),
    teacher("GONE", { is_active: false }),
  ]);
  vi.spyOn(courses, "fetchCatalogCourses").mockResolvedValue({
    live: true,
    courses: ["CSE-1101", "CSE-2201"].map((code) => ({
      id: code,
      code,
      title: `Title of ${code}`,
      credit: 3,
      dept_code: "CSE",
      class_type: "theory",
      default_weekly_sessions: null,
      is_active: true,
    })),
  } as unknown as Awaited<ReturnType<typeof courses.fetchCatalogCourses>>);
  vi.spyOn(batches, "fetchSectionPolicies").mockResolvedValue({
    live: true,
    sections: ["A", "B", "C"].map((section) => ({ batch: "62", section, is_active: true })),
  } as unknown as Awaited<ReturnType<typeof batches.fetchSectionPolicies>>);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const open = (page = <ManageCourseAssignmentsPage />) =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <TooltipProvider>
        <MemoryRouter>{page}</MemoryRouter>
      </TooltipProvider>
    </QueryClientProvider>,
  );
const saved = async () => (await fetchDistributionBoardSnapshot(true))?.rows ?? [];
const short = async () =>
  (await saved()).map((r) => `${r.courseCode} ${r.sectionKey} ${r.teacherAcronyms.join("/")}`.trim());
const save = (rows: ReturnType<typeof sheet>, basedOn?: string | null) =>
  saveDistributionBoardSnapshot({ sourceName: "Saved.xlsx", rows, basedOn }, true);
const pick = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const choices = (label: string) =>
  within(screen.getByLabelText(label))
    .getAllByRole("option")
    .map((o) => (o as HTMLOptionElement).value);

const twoRows = () =>
  sheet("62\tA\tCSE-1101\tTitle of CSE-1101\t3\t\tCSE\t40\tT1", "62\tB\tCSE-1101\tTitle of CSE-1101\t3\t\tCSE\t40\tT1");

describe("Course Assignments page", () => {
  it("adds an assignment from real teachers, courses and sections, with nothing else to allow", async () => {
    open();
    await screen.findByText("No course assignments yet");
    fireEvent.click(screen.getByRole("button", { name: "Add Assignment" }));
    const dialog = await screen.findByTestId("add-assignment-dialog");
    await waitFor(() => expect(choices("Teacher")).toEqual(["", "__new_teacher__", "T1", "T2"]));
    expect(choices("Course")).toEqual(["", "CSE-1101", "CSE-2201"]);
    pick("Course", "CSE-1101");
    pick("Batch", "62");
    fireEvent.click(within(dialog).getByLabelText("A"));
    fireEvent.click(within(dialog).getByLabelText("C"));
    pick("Teacher", "T2");
    fireEvent.click(within(dialog).getByRole("button", { name: "Add 2 Assignments" }));
    // Nothing is saved until the person says so.
    expect(await saved()).toEqual([]);
    fireEvent.click(await screen.findByRole("button", { name: /Save Assignments/ }));
    await waitFor(async () => expect(await short()).toEqual(["CSE-1101 62-A T2", "CSE-1101 62-C T2"]));
  });

  it("refuses to add a section that already has the course", async () => {
    await save(twoRows());
    open();
    await screen.findByTestId("course-assignments-table");
    fireEvent.click(screen.getByRole("button", { name: "Add Assignment" }));
    const dialog = await screen.findByTestId("add-assignment-dialog");
    await waitFor(() => expect(choices("Course")).toContain("CSE-1101"));
    pick("Course", "CSE-1101");
    pick("Batch", "62");
    fireEvent.click(within(dialog).getByLabelText("A"));
    expect((await within(dialog).findByRole("alert")).textContent).toContain(
      "CSE-1101 for 62-A is listed more than once",
    );
  });

  it("changes the teacher, removes a row, and saves the same list", async () => {
    await save(twoRows());
    open();
    await screen.findByTestId("course-assignments-table");
    await waitFor(() => expect(choices("Teacher for CSE-1101 62-A")).toEqual(["", "__new_teacher__", "T1", "T2"]));
    pick("Teacher for CSE-1101 62-A", "T2");
    fireEvent.click(screen.getByRole("button", { name: "Remove CSE-1101 62-B" }));
    fireEvent.click(await screen.findByRole("button", { name: /Save Assignments/ }));
    await waitFor(async () => expect(await short()).toEqual(["CSE-1101 62-A T2"]));
  });

  it("keeps an inactive teacher's assignment, marks it, and offers the teacher nowhere else", async () => {
    await save(sheet("62\tA\tCSE-1101\tX\t3\t\tCSE\t40\tGONE", "62\tB\tCSE-1101\tX\t3\t\tCSE\t40\tT1"));
    open();
    await screen.findByText("GONE is inactive in Faculty");
    expect(choices("Teacher for CSE-1101 62-A")).toContain("GONE");
    expect(choices("Teacher for CSE-1101 62-B")).not.toContain("GONE");
    // An old problem does not stop an unrelated change.
    pick("Teacher for CSE-1101 62-B", "T2");
    fireEvent.click(await screen.findByRole("button", { name: /Save Assignments/ }));
    await waitFor(async () =>
      expect(await short()).toEqual(["CSE-1101 62-A GONE", "CSE-1101 62-B T2"]),
    );
  });

  it("imports a workbook into the same list without duplicates and reports unclear rows", async () => {
    await save(twoRows());
    const file = new File(
      [
        buildCourseDistributionXlsx(
          boardRowsToOfferingRows(
            sheet(
              "62\tA\tCSE-1101\tTitle of CSE-1101\t3\t\tCSE\t40\tT1",
              "62\tB\tCSE-1101\tTitle of CSE-1101\t3\t\tCSE\t40\tT2",
              "62\tZ\tCSE-2201\tTitle of CSE-2201\t3\t\tCSE\t40\tT2",
            ),
          ),
        ) as BlobPart,
      ],
      "New.xlsx",
    );
    open();
    await screen.findByTestId("course-assignments-table");
    fireEvent.change(screen.getByTestId("distribution-board-file-input"), {
      target: { files: [file] },
    });
    const summary = await screen.findByTestId("import-assignments-summary");
    expect(summary.textContent).toContain("1 added · 0 removed · 1 with another teacher · 1 unchanged");
    expect(summary.textContent).toContain("Not in Batches & Sections (1)");
    expect(await short()).toEqual(["CSE-1101 62-A T1", "CSE-1101 62-B T1"]);

    fireEvent.click(screen.getByRole("button", { name: "Replace Assignments" }));
    await waitFor(async () =>
      expect(await short()).toEqual(["CSE-1101 62-A T1", "CSE-1101 62-B T2", "CSE-2201 62-Z T2"]),
    );
    // The imported rows are the ones shown and edited here.
    expect((screen.getByLabelText("Teacher for CSE-1101 62-B") as HTMLSelectElement).value).toBe("T2");
  });

  it("does not create assignments from the course catalog", async () => {
    open();
    await screen.findByText("No course assignments yet");
    expect(courses.fetchCatalogCourses).toHaveBeenCalled();
    expect(await saved()).toEqual([]);
  });

  it("does not overwrite what someone else saved meanwhile", async () => {
    const first = await save(twoRows());
    await new Promise((r) => setTimeout(r, 5));
    await save(twoRows().slice(0, 1), first.updatedAt);
    await expect(save(twoRows(), first.updatedAt)).rejects.toThrow(AssignmentsChangedError);
    await expect(save(twoRows(), null)).rejects.toThrow(AssignmentsChangedError);
    expect(await saved()).toHaveLength(1);
  });
});

describe("Faculty page", () => {
  it("shows the same number in the table and in the read-only list", async () => {
    await save(
      sheet(
        "62\tA\tCSE-1101\tX\t3\t\tCSE\t40\tT1",
        "62\tB\tCSE-1101\tX\t3\t\tCSE\t40\tT1",
        "62\tA\tCSE-2201\tY\t3\t\tCSE\t40\tT1",
        "62\tC\tCSE-1101\tX\t3\t\tCSE\t40\tT2",
      ),
    );
    open(<ManageFacultyPage />);
    const cell = await screen.findByTestId("section-assignments-T1");
    await waitFor(() => expect(cell.textContent).toBe("3"));
    expect(screen.getByTestId("section-assignments-T2").textContent).toBe("1");
    expect(screen.getByRole("columnheader", { name: /Section Assignments/ })).toBeTruthy();

    fireEvent.click(cell);
    const list = await screen.findByTestId("faculty-section-assignments");
    expect(within(list).getAllByTestId("faculty-section-assignment")).toHaveLength(3);
    expect(within(list).getByTestId("faculty-section-assignments-count").textContent).toBe("3");
    expect(within(list).queryAllByRole("combobox")).toHaveLength(0);
    expect(within(list).queryAllByRole("textbox")).toHaveLength(0);
    expect(
      within(list).getByRole("link", { name: "Change in Course Assignments" }).getAttribute("href"),
    ).toBe("/admin/timetable/course-assignments?faculty=T1");
  });

  it("shows where a teacher works, keeps education apart, and leaves the unknown unknown", async () => {
    open(<ManageFacultyPage />);
    const row = (await screen.findByTestId("section-assignments-T1")).closest("tr")!;
    expect(row.textContent).toContain("CSE");
    expect(row.textContent).not.toContain("Physics");
    // T2 has only the old, unverified value.
    const other = screen.getByTestId("section-assignments-T2").closest("tr")!;
    expect(other.textContent).toContain("Not recorded");
    expect(other.textContent).not.toContain("EEE");

    fireEvent.click(screen.getByTestId("section-assignments-T1"));
    await waitFor(() => expect(screen.getByDisplayValue("Physics")).toBeTruthy());
    expect(screen.getByDisplayValue("Some University")).toBeTruthy();
    expect(screen.getByDisplayValue("Teacher T1")).toBeTruthy();
  });
});

describe("saving a teacher", () => {
  it("never writes assignments or the old department", () => {
    const payload = faculty.toFullFacultyWritePayload(
      {
        acronym: "T1",
        off_days: [],
        is_active: true,
        employment_dept: "CSE",
        education_dept: "Physics",
        dept: "EEE",
        courses: ["CSE-1101"],
      } as faculty.FacultyWriteInput,
      true,
    );
    expect(payload).toMatchObject({ employment_dept: "CSE", education_dept: "Physics" });
    expect(payload).not.toHaveProperty("dept");
    expect(payload).not.toHaveProperty("courses");
    // A caller that does not know a field leaves it as it is.
    expect(payload).not.toHaveProperty("education_degree");
  });
});
