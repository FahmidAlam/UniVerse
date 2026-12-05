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
  batchSaveFacultyEligibility: vi.fn(),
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
    batchSaveFacultyEligibility: mocks.batchSaveFacultyEligibility,
    bulkSetEligibilityStatus: vi.fn(),
    deleteEligibilityRecords: vi.fn(),
    upsertEligibilityRecord: vi.fn(),
    fetchDistributionBoardSnapshot: vi.fn().mockResolvedValue(null),
  };
});

vi.mock("@/features/admin/services/facultyService", () => ({
  fetchFaculty: mocks.fetchFaculty,
}));

vi.mock("@/features/auth/AuthProvider", () => ({
  useAuth: () => ({ isDevPreview: true }),
}));

vi.mock("@/components/ui/CommandCombobox", () => ({
  CommandCombobox: ({
    id,
    value,
    onChange,
    options,
    placeholder,
  }: {
    id: string;
    value: string;
    onChange: (value: string) => void;
    options: Array<{ value: string; label: string }>;
    placeholder: string;
  }) => (
    <select
      id={id}
      aria-label={placeholder}
      value={value}
      onChange={(event) => onChange(event.target.value)}
    >
      <option value="">{placeholder}</option>
      {options.map((option) => (
        <option key={option.value} value={option.value}>
          {option.label}
        </option>
      ))}
    </select>
  ),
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
  ]);
  mocks.fetchDynamicCourseOptions.mockResolvedValue([
    { code: "CSE-1101", title: "Programming" },
    { code: "CSE-2101", title: "Data Structures" },
  ]);
  mocks.fetchAvailableSections.mockResolvedValue(["66-A", "66-B"]);
  mocks.batchSaveFacultyEligibility.mockResolvedValue(undefined);
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("course eligibility admin controls", () => {
  it("saves Allowed, Blocked, and section-required choices as live batch drafts", async () => {
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "By Teacher" }));
    await screen.findByRole("option", { name: "A. B. Member" });
    fireEvent.change(screen.getByLabelText("Choose faculty..."), {
      target: { value: "ABM" },
    });
    await screen.findByLabelText("CSE-1101 eligibility status");

    fireEvent.change(screen.getByLabelText("CSE-1101 eligibility status"), {
      target: { value: "allowed" },
    });
    fireEvent.click(screen.getByText("Section preferences and requirements"));
    fireEvent.change(screen.getByLabelText("CSE-1101 section rule"), {
      target: { value: "required" },
    });
    fireEvent.click(screen.getByLabelText("66-A"));
    fireEvent.change(screen.getByLabelText("CSE-2101 eligibility status"), {
      target: { value: "blocked" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save Changes" }));

    await waitFor(() => {
      expect(mocks.batchSaveFacultyEligibility).toHaveBeenCalledWith(
        "ABM",
        expect.arrayContaining([
          expect.objectContaining({
            courseCode: "CSE-1101",
            status: "allowed",
            preferredSections: ["66-A"],
            sectionConstraintMode: "required",
          }),
          expect.objectContaining({
            courseCode: "CSE-2101",
            status: "blocked",
          }),
        ]),
        [],
        true,
      );
    });
  });

  it("preselects faculty and filters the course from eligibility deep-link params", async () => {
    mocks.fetchEligibilityRecords.mockResolvedValue([
      {
        id: "elig-zaa-1151",
        acronym: "ZAA",
        course_code: "CSE-1151",
        is_eligible: false,
        priority: null,
        preferred_sections: [],
        section_constraint_mode: "none",
        created_at: "2026-11-26T00:00:00Z",
        updated_at: "2026-11-26T00:00:00Z",
      },
    ]);
    mocks.fetchFaculty.mockResolvedValue([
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
      { code: "CSE-1151", title: "Discrete Mathematics" },
      { code: "CSE-1101", title: "Programming" },
    ]);

    renderPage(
      "/admin/timetable/course-eligibility?faculty=ZAA&course=CSE-1151",
    );

    await screen.findByRole("option", { name: "Z. A. Advisor" });
    const facultySelect = screen.getByLabelText(
      "Choose faculty...",
    ) as HTMLSelectElement;
    expect(facultySelect.value).toBe("ZAA");
    const courseSearch = screen.getByLabelText(
      "Filter derived courses",
    ) as HTMLInputElement;
    expect(courseSearch.value).toBe("CSE-1151");
    expect(
      await screen.findByLabelText("CSE-1151 eligibility status"),
    ).toBeTruthy();
  });
});
