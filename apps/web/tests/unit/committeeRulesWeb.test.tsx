import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/Tooltip";
import type { SectionPolicyRecord } from "@/features/admin/services/batchesService";
import type { DistributionBoardSnapshot } from "@/features/admin/services/courseAssignmentsService";
import type { TimetableFacultyRecord } from "@/features/admin/services/facultyService";
import {
  keepSemesterItems,
  pendingSemesterItems,
  sameSemester,
} from "@/features/admin/services/semesterReviewService";
import { ReadyCheckPanel, readyItems } from "@/features/routine/components/ReadyCheckPanel";
import { SolverExecutionConduit } from "@/features/routine/components/SolverExecutionConduit";
import { fixLinkFor } from "@/features/routine/services/conflictFixes";
import { buildCourseDistributionXlsx } from "@/features/routine/services/distributionXlsxBuilder";
import {
  checkReadiness,
  fingerprintInput,
  resumeJob,
} from "@/features/routine/services/timetableEngineService";
import { blockingValidationErrorFor } from "@/features/routine/services/validationGate";
import { parseDistributionBoardRowsFromText } from "@/features/routine/services/workbookCourseScanner";
import { detectSemesterLabelFromXlsxBytes } from "@/features/routine/services/workbookSemesterScanner";
import type { ReadinessItem, ReadinessReport } from "@/features/routine/types";
import {
  CourseRuleFields,
  FacultyRuleFields,
  SectionRuleFields,
} from "@/features/scheduling/components/CommitteeRuleFields";
import { DEFAULT_POLICY_SNAPSHOT_FORM } from "@/features/scheduling/services/policySnapshotService";

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), message: vi.fn(), warning: vi.fn() },
}));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function show(ui: React.ReactElement) {
  return render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <TooltipProvider>
        <MemoryRouter>{ui}</MemoryRouter>
      </TooltipProvider>
    </QueryClientProvider>,
  );
}

const item = (patch: Partial<ReadinessItem>): ReadinessItem => ({
  rule: "R7",
  severity: "blocker",
  code: "faculty_capacity_shortage",
  entity_type: "faculty",
  entity_id: "TNA",
  message: "TNA needs 14 classes but has 10 open slots.",
  proven: true,
  ...patch,
});
const report = (patch: Partial<ReadinessReport>): ReadinessReport => ({
  ready: true,
  blockers: [],
  warnings: [],
  notes: [],
  capacity: [
    {
      kind: "theory",
      label: "Theory",
      needed: 602,
      available: 608,
      spare: 6,
      rooms: [{ name: "RAB-101", slots: 48 }],
      may_use_labs: 0,
    },
  ],
  totals: { courses: 482, classes: 922, teachers: 83 },
  ...patch,
});
const panel = (value: ReadinessReport | null, extra = {}) => (
  <ReadyCheckPanel
    report={value}
    isChecking={false}
    error={null}
    isDevPreview
    onRecheck={vi.fn()}
    onImportFaculty={vi.fn()}
    {...extra}
  />
);

describe("Ready check", () => {
  it("is one calm line when nothing is wrong", () => {
    show(panel(report({})));
    const box = screen.getByTestId("ready-check-panel");
    expect(box.dataset.state).toBe("ready");
    expect(within(box).getByText("Ready to make the routine")).toBeTruthy();
    expect(box.textContent).toContain("482 courses · 922 classes a week · 83 teachers");
    expect(screen.queryByRole("button", { name: "Fix Step by Step" })).toBeNull();
  });

  it("shows each problem with its reason and a link to the exact record", () => {
    show(panel(report({ ready: false, blockers: [item({})] })));
    expect(screen.getByTestId("ready-check-panel").dataset.state).toBe("blocked");
    expect(screen.getByText(/needs 14 classes but has 10/)).toBeTruthy();
    expect(
      screen.getByRole("link", { name: /Fix in Faculty/ }).getAttribute("href"),
    ).toBe("/admin/timetable/faculty?edit=TNA");
  });

  it("walks through the problems one at a time and moves on when one is fixed", () => {
    const first = item({});
    const second = item({ entity_id: "KCM", message: "KCM has no open slot." });
    const client = new QueryClient();
    const tree = (value: ReadinessReport) => (
      <QueryClientProvider client={client}>
        <TooltipProvider>
          <MemoryRouter>{panel(value)}</MemoryRouter>
        </TooltipProvider>
      </QueryClientProvider>
    );
    const view = render(tree(report({ ready: false, blockers: [first, second] })));
    fireEvent.click(screen.getByRole("button", { name: "Fix Step by Step" }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText("Step 1 of 2")).toBeTruthy();
    view.rerender(tree(report({ ready: false, blockers: [second] })));
    expect(within(dialog).getByText("Step 1 of 1")).toBeTruthy();
    expect(within(dialog).getByText("KCM has no open slot.")).toBeTruthy();
    view.rerender(tree(report({})));
    expect(within(dialog).getByText("Everything is fixed")).toBeTruthy();
  });

  it("offers one action for all teachers missing from the faculty list", () => {
    const missing = (entity_id: string) =>
      item({ code: "teacher_not_in_faculty_list", entity_id, severity: "warning" });
    const items = readyItems(report({ warnings: [missing("MAH"), missing("XYZ")] }));
    expect(items).toHaveLength(1);
    expect(items[0]!.conflict.teachers).toEqual(["MAH", "XYZ"]);
    show(panel(report({ warnings: [missing("MAH")] })));
    expect(screen.getByRole("link").getAttribute("href")).toContain("/admin/timetable/faculty");
  });

  it("does not promise a run when the saved rules could not be read", () => {
    show(panel(null, { error: "The saved courses could not be read.", canRunAnyway: false }));
    const text = screen.getByTestId("ready-check-panel").textContent;
    expect(text).toContain("The saved courses could not be read.");
    expect(text).not.toContain("You can still make the routine");
  });

  it("keeps a long list short until asked", () => {
    const blockers = Array.from({ length: 9 }, (_, i) =>
      item({ entity_id: `T${i}`, message: `Problem ${i}` }),
    );
    show(panel(report({ ready: false, blockers })));
    expect(screen.getAllByText(/^Problem \d$/)).toHaveLength(6);
    fireEvent.click(screen.getByRole("button", { name: "Show All 9" }));
    expect(screen.getAllByText(/^Problem \d$/)).toHaveLength(9);
  });

  it("never sends a list of names as one record", () => {
    expect(fixLinkFor(item({ entity_id: "MAH, XYZ" })).to).toBe("/admin/timetable/faculty");
  });
});

describe("Save and resume", () => {
  it("shows the finished days and how often the run was resumed", () => {
    const conduit = (resumeCount: number) => (
      <SolverExecutionConduit
        jobId="job-1"
        activeStageIdx={2}
        isBusy
        isDone={false}
        isError={false}
        elapsedText="1m"
        progress={0.5}
        progressDetail={{ phase: "day_solve", days_done: 4, days_total: 7 } as never}
        resumeCount={resumeCount}
        survivesRestart
      />
    );
    const view = show(conduit(0));
    expect(screen.getByTestId("solver-saved-steps").textContent).toBe("Day 4 of 7 finished");
    view.unmount();
    show(conduit(1));
    expect(screen.getByTestId("solver-saved-steps").textContent).toBe(
      "Day 4 of 7 finished · resumed once",
    );
    expect(screen.getByText(/Each finished day is saved/)).toBeTruthy();
  });

  it("resumes or starts over, and sends the input it expects", async () => {
    const calls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        calls.push(String(url));
        return new Response("{}", { status: 202 });
      }),
    );
    await resumeJob("job 1", { inputFingerprint: "abc" });
    await resumeJob("job 1", { startOver: true });
    expect(calls[0]).toMatch(/\/jobs\/job%201\/resume\?input_fingerprint=abc$/);
    expect(calls[1]).toMatch(/\/jobs\/job%201\/resume\?start_over=true$/);
  });

  it("passes on why a run cannot be resumed", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(JSON.stringify({ detail: "The distribution has changed." }), {
            status: 409,
            headers: { "Content-Type": "application/json" },
          }),
      ),
    );
    await expect(resumeJob("job-1")).rejects.toThrow("The distribution has changed.");
  });

  it("gives the same fingerprint only to the same input", async () => {
    const bytes = new Uint8Array([1, 2, 3]);
    const one = await fingerprintInput('{"a":1}', bytes);
    expect(one).toMatch(/^[0-9a-f]{64}$/);
    expect(await fingerprintInput('{"a":1}', bytes)).toBe(one);
    expect(await fingerprintInput('{"a":2}', bytes)).not.toBe(one);
    expect(await fingerprintInput('{"a":1}', new Uint8Array([1, 2]))).not.toBe(one);
  });

  it("rejects an answer from the engine that is not a ready check", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response('{"hello":1}', { status: 200 })),
    );
    await expect(
      checkReadiness({ file: new File(["x"], "a.xlsx"), configJson: "{}" }),
    ).rejects.toThrow();
  });
});

describe("Two days off before publishing", () => {
  it("stops a routine in which a teacher works more days than allowed", () => {
    const validation = {
      ok: false,
      policy_violations: { faculty_weekly_days_off_violations: 2 },
    };
    expect(blockingValidationErrorFor(validation, "FEASIBLE")).toContain("2 ");
    expect(blockingValidationErrorFor(validation, "FEASIBLE")).toContain("FAC-09");
  });
});

const matrix = (lines: string[]) =>
  parseDistributionBoardRowsFromText(
    [
      "Batch\tSection\tCourse Code\tCourse Title\tCredit\tPrerequisite\tConducting Dept\tNo. of Students\tTeacher",
      ...lines,
    ].join("\n"),
  );

describe("New semester", () => {
  const section = (patch: Partial<SectionPolicyRecord>) =>
    ({
      batch: "62",
      section: "A",
      calendar_system: "trimester",
      is_active: true,
      avoid_days: ["Friday"],
      ...patch,
    }) as SectionPolicyRecord;
  const data = {
    board: {
      sourceName: "Main_Distribution_Spring_2027.xlsx",
      rowCount: 482,
      updatedAt: "2026-12-01T00:00:00Z",
    } as DistributionBoardSnapshot,
    sections: [section({}), section({ batch: "70" }), section({ batch: "9", is_active: false })],
    faculty: [
      {
        acronym: "SDR",
        is_active: true,
        preferred_slots: [{ day: "Sunday", period_idx: 2 }],
      } as TimetableFacultyRecord,
    ],
  };
  const everything = ["matrix", "tri_batches", "teacher_slots", "avoid_days"] as const;

  it("lists last semester's values once the semester changes", () => {
    const review = { semester: "Spring 2027", kept: [...everything] };
    expect(pendingSemesterItems({ ...data, review, semester: "Spring-2027" })).toEqual([]);
    const items = pendingSemesterItems({ ...data, review, semester: "Summer 2027" });
    expect(items.map((i) => i.id)).toEqual([...everything]);
    expect(items.find((i) => i.id === "tri_batches")?.value).toBe("62, 70");
  });

  it("does not ask about a matrix whose name already says this semester", () => {
    const items = pendingSemesterItems({
      ...data,
      review: { semester: "", kept: [] },
      semester: "Spring 2027",
    });
    expect(items.map((i) => i.id)).not.toContain("matrix");
  });

  it("remembers what was kept, for that semester only", async () => {
    await keepSemesterItems("Fall 2027", ["matrix"], true);
    const second = await keepSemesterItems("Fall 2027", ["avoid_days"], true);
    expect(second.kept).toEqual(["matrix", "avoid_days"]);
    const next = await keepSemesterItems("Spring 2028", ["tri_batches"], true);
    expect(next).toEqual({ semester: "Spring 2028", kept: ["tri_batches"] });
  });

  it("compares semester names however they are written", () => {
    expect(sameSemester("Spring 2027", "dist_Spring_2027.xlsx")).toBe(true);
    expect(sameSemester("Spring 2027", "Spring 2026")).toBe(false);
    expect(sameSemester("", "")).toBe(false);
  });
});

describe("Committee rules in Policy Studio", () => {
  function Host({ onPolicy }: { onPolicy: (p: unknown) => void }) {
    const [policy, setPolicy] = useState(() =>
      structuredClone(DEFAULT_POLICY_SNAPSHOT_FORM.policyPayload),
    );
    const onChange = (patch: Partial<typeof policy>) => {
      const next = { ...policy, ...patch };
      setPolicy(next);
      onPolicy(next);
    };
    return (
      <>
        <SectionRuleFields policy={policy} onChange={onChange} />
        <FacultyRuleFields policy={policy} onChange={onChange} />
        <CourseRuleFields policy={policy} onChange={onChange} />
      </>
    );
  }

  it("writes each change into the policy that the engine reads", async () => {
    const onPolicy = vi.fn();
    const last = () => onPolicy.mock.lastCall![0];
    show(<Host onPolicy={onPolicy} />);

    fireEvent.change(screen.getByLabelText("5 or more"), { target: { value: "4" } });
    expect(last().adjunct_day_limits).toMatchObject({ two_courses: 2, five_plus_courses: 4 });

    const triMax = document.getElementById("policy-days-trimester-max")!;
    fireEvent.change(triMax, { target: { value: "2" } });
    expect(last().section_day_targets.trimester).toEqual({ target_days: 2, max_days: 2 });

    fireEvent.click(screen.getByTestId("policy-never-single"));
    await waitFor(() => expect(last().never_single_class_day).toBe(false));
    fireEvent.click(screen.getByTestId("policy-min-days-off"));
    expect(last().faculty_min_days_off).toBeNull();
  });

  it("ignores a cleared number instead of saving zero", () => {
    const onPolicy = vi.fn();
    show(<Host onPolicy={onPolicy} />);
    fireEvent.change(screen.getByLabelText("5 or more"), { target: { value: "" } });
    expect(onPolicy).not.toHaveBeenCalled();
  });
});
