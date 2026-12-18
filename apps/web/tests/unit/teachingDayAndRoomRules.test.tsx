import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactElement } from "react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as batchesService from "@/features/admin/services/batchesService";
import * as assignmentsService from "@/features/admin/services/courseAssignmentsService";
import * as coursesService from "@/features/admin/services/coursesService";
import * as facultyService from "@/features/admin/services/facultyService";
import * as roomsService from "@/features/admin/services/roomsService";
import * as settingsService from "@/features/admin/services/settingsService";
import * as engineConfig from "@/features/routine/services/buildEngineConfig";
import {
  appointmentProblems,
  classProblems,
} from "@/features/admin/services/appointTeacher";
import type { TimetableFacultyRecord } from "@/features/admin/services/facultyService";
import { getDefaultPeriods7, getDefaultSettings } from "@/features/admin/services/settingsService";
import { TimetableSettingsPage } from "@/features/admin/pages/TimetableSettingsPage";
import { RoutineSlotForm } from "@/features/routine/components/RoutineSlotForm";
import { SolverDiagnosticsPanel } from "@/features/routine/components/SolverDiagnosticsPanel";
import * as engine from "@/features/routine/services/timetableEngineService";
import type { RoutineRow, SolverOutcomeDiagnostics } from "@/features/routine/types";
import { CommitteeRulesPage } from "@/features/scheduling/pages/CommitteeRulesPage";
import {
  DEFAULT_POLICY_SNAPSHOT_FORM,
  readActivePolicySnapshot,
  savePolicySnapshot,
} from "@/features/scheduling/services/policySnapshotService";

vi.mock("@/features/auth/AuthProvider", async (load) => ({
  ...(await load<typeof import("@/features/auth/AuthProvider")>()),
  useAuth: () => ({ status: "authenticated", isDevPreview: false, profile: null }),
}));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const wrap = (ui: ReactElement) =>
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <MemoryRouter>{ui}</MemoryRouter>
    </QueryClientProvider>,
  );

const periods = getDefaultPeriods7();
const person = (over: Partial<TimetableFacultyRecord> = {}) =>
  ({
    id: "T",
    acronym: "T",
    full_name: "Teacher T",
    off_days: [],
    is_active: true,
    employment_type: "permanent",
    ...over,
  }) as unknown as TimetableFacultyRecord;
let n = 0;
const held = (day: string, slot: number, over: Partial<RoutineRow> = {}) =>
  ({
    id: `r${n++}`,
    day,
    time_start: `${periods[slot - 1]!.start}:00`,
    time_end: `${periods[slot - 1]!.end}:00`,
    subject: "Course",
    subject_code: "CSE-1101",
    teacher_code: "N1",
    teacher_codes: ["N1"],
    room: "R1",
    batch: "66",
    section: "A",
    semester: 1,
    is_active: true,
    is_service: false,
    ...over,
  }) as RoutineRow;

/** A saved policy row, as the database returns it. */
const savedPolicy = (policy_payload: Record<string, unknown>) =>
  readActivePolicySnapshot(
    {},
    { rpc: (async () => ({ data: { id: "p", version: 4, policy_payload }, error: null })) as never },
  );

describe("saving and sending the new inputs", () => {
  const room = {
    name: "ACL-2",
    is_lab: true,
    is_gallery: false,
    is_active: true,
    excluded_batches_theory: ["70"],
    excluded_batches_lab: ["70"],
  };
  const teacher = {
    acronym: "T",
    off_days: [],
    is_active: true,
    required_rooms_theory: ["RAB-302"],
    required_rooms_lab: ["ACL-1"],
  };
  const section = {
    batch: "63",
    section: "E",
    calendar_system: "bi_semester" as const,
    student_count: 40,
    is_active: true,
    required_off_days: ["Friday"],
  };

  it("writes them only once the database has the columns", () => {
    expect(roomsService.toFullRoomWritePayload(room, true)).toMatchObject({
      excluded_batches_theory: ["70"],
      excluded_batches_lab: ["70"],
    });
    expect(roomsService.toFullRoomWritePayload(room, false)).not.toHaveProperty("excluded_batches_lab");
    expect(facultyService.toFullFacultyWritePayload(teacher, true, true)).toMatchObject({
      required_rooms_theory: ["RAB-302"],
      required_rooms_lab: ["ACL-1"],
    });
    expect(facultyService.toFullFacultyWritePayload(teacher, true, false)).not.toHaveProperty("required_rooms_lab");
    expect(batchesService.toSectionPolicyWritePayload(section, true, true)).toMatchObject({
      required_off_days: ["Friday"],
    });
    expect(batchesService.toSectionPolicyWritePayload(section, true, false)).not.toHaveProperty("required_off_days");
  });

  it("refuses a day that is both off and avoided", () => {
    expect(() =>
      batchesService.toSectionPolicyWritePayload({ ...section, avoid_days: ["Friday"] }, true, true),
    ).toThrow();
  });

  it("reaches the engine request", () => {
    const { config } = engineConfig.assembleEngineConfigFromRecords({
      rooms: [{ id: "r", building: null, capacity: null, dept: "CSE", ...room }] as never,
      faculty: [{ id: "t", ...person(), ...teacher }] as never,
      sectionPolicies: [{ id: "s", ...section }] as never,
      settings: getDefaultSettings(),
      hasSettings: true,
      includeGateCFields: true,
    });
    const sent = JSON.parse(JSON.stringify(config)) as Record<string, unknown>;
    expect((sent.rooms as unknown[])[0]).toMatchObject({ excluded_batches_lab: ["70"] });
    expect((sent.teachers as unknown[])[0]).toMatchObject({ required_rooms_theory: ["RAB-302"] });
    expect(JSON.stringify(sent)).toContain('"required_off_days":["Friday"]');
  });
});

describe("the saved policy", () => {
  it("ignores settings that moved or were retired, and still loads", async () => {
    const record = await savedPolicy({
      adjunct_day_bands: { two_courses_max_days: 1 },
      low_credit_cse_theory_consecutive: true,
      guest_pending_availability_mode: "strict_whitelist",
      green_slots_mode: "strict_days",
    });
    for (const gone of [
      "adjunct_day_bands",
      "low_credit_cse_theory_consecutive",
      "guest_pending_availability_mode",
    ]) {
      expect(record!.policy_payload).not.toHaveProperty(gone);
    }
    expect(record!.policy_payload.adjunct_day_limits).toMatchObject({
      two_courses: 2,
      three_courses: 3,
      four_courses: 4,
      five_plus_courses: 5,
    });
  });

  it("says which rules are only built-in values, and can be saved as it is", async () => {
    const policy = await import("@/features/scheduling/services/policySnapshotService");
    const record = await savedPolicy({ friday_layout: true });
    expect(record!.unsaved_rules).toContain("section_max_total_gaps");
    expect(record!.unsaved_rules).not.toContain("friday_layout");
    vi.spyOn(policy, "readActivePolicySnapshot").mockResolvedValue(record);
    const save = vi
      .spyOn(policy, "savePolicySnapshot")
      .mockImplementation(async (input) => ({
        ...record!,
        version: 5,
        policy_payload: input.policyPayload,
        unsaved_rules: [],
      }));
    wrap(<CommitteeRulesPage />);
    await screen.findByTestId("unsaved-built-in-rules");
    const button = screen.getByTestId("save-policy-snapshot-btn") as HTMLButtonElement;
    expect(button.disabled).toBe(false);
    fireEvent.click(button);
    await waitFor(() => expect(screen.queryByTestId("unsaved-built-in-rules")).toBeNull());
    expect(save.mock.calls[0]![0].policyPayload).toMatchObject({
      section_max_total_gaps: 1,
      faculty_min_classes_per_day: 2,
      count_booked_in_daily_load: false,
      adjunct_prefer_consecutive_off_days: false,
      faculty_consecutive_off_days: true,
    });
    expect((screen.getByTestId("save-policy-snapshot-btn") as HTMLButtonElement).disabled).toBe(true);
  });

  it("saves each new rule from its own control", async () => {
    const policy = await import("@/features/scheduling/services/policySnapshotService");
    vi.spyOn(policy, "readActivePolicySnapshot").mockResolvedValue(null);
    const save = vi.spyOn(policy, "savePolicySnapshot").mockRejectedValue(new Error("stop here"));
    wrap(<CommitteeRulesPage />);
    fireEvent.change(
      await screen.findByLabelText("Maximum total gaps between classes for a cohort"),
      { target: { value: "9" } },
    );
    fireEvent.change(screen.getByLabelText("At least", { selector: "#policy-daily-min" }), {
      target: { value: "1" },
    });
    fireEvent.click(screen.getByTestId("policy-count-booked"));
    fireEvent.click(screen.getByTestId("policy-adjunct-off-days"));
    fireEvent.click(screen.getByTestId("policy-days-off-in-a-row"));
    fireEvent.click(screen.getByTestId("save-policy-snapshot-btn"));
    await waitFor(() => expect(save).toHaveBeenCalled());
    expect(save.mock.calls[0]![0].policyPayload).toMatchObject({
      section_max_total_gaps: 5,
      faculty_min_classes_per_day: 1,
      count_booked_in_daily_load: true,
      adjunct_prefer_consecutive_off_days: true,
      faculty_consecutive_off_days: false,
    });
  });

  it("keeps the old save function's contract", async () => {
    const rpc = vi.fn(async () => ({ data: { id: "p" }, error: null }));
    await savePolicySnapshot(DEFAULT_POLICY_SNAPSHOT_FORM, { rpc: rpc as never });
    const sent = JSON.stringify(rpc.mock.calls[0]);
    expect(sent).not.toContain("adjunct_day_bands");
  });
});

describe("appointing a teacher", () => {
  const check = (
    who: TimetableFacultyRecord,
    classes: RoutineRow[],
    policy: Partial<typeof DEFAULT_POLICY_SNAPSHOT_FORM.policyPayload> = {},
  ) =>
    appointmentProblems({
      classes,
      routine: classes,
      teacher: who,
      rowsAfter: [],
      periods,
      workingDays: getDefaultSettings().working_days,
      policy: { ...DEFAULT_POLICY_SNAPSHOT_FORM.policyPayload, ...policy },
      labCodes: new Set(["CSE-1102"]),
    }).map((p) => p.message);

  it("names a class outside the rooms they asked for, by kind of class", () => {
    const who = person({ required_rooms_theory: ["R1"], required_rooms_lab: ["ACL-1"] });
    const theory = held("Sunday", 1);
    const lab = held("Sunday", 2, { subject_code: "CSE-1102", room: "ACL-2" });
    expect(check(who, [theory, lab])).toEqual([
      "They asked for ACL-1, and this class is in ACL-2",
    ]);
  });

  it("names a teaching day with one class, and counts bookings only when told to", () => {
    const classes = [held("Sunday", 1), held("Sunday", 2), held("Monday", 2)];
    const who = person({ external_blocked_slots: [{ day: "Monday", period_idx: 4 }] });
    expect(check(who, classes)).toEqual(["Only 1 class on Monday, and a teaching day needs 2"]);
    expect(check(who, classes, { count_booked_in_daily_load: true })).toEqual([]);
  });

  it("keeps any guest inside their own slots, whatever the name", () => {
    const slots = { preferred_slots: [{ day: "Sunday", period_idx: 1 }] };
    const at = held("Sunday", 2);
    expect(classProblems(person(slots), at, [], periods)).toEqual([]);
    for (const mark of [
      { employment_type: "guest" as const },
      { employment_type: "adjunct" as const, is_sust_adjunct: true },
      { preferred_slots_mode: "strict" as const },
    ]) {
      expect(classProblems(person({ ...slots, ...mark }), at, [], periods)).toHaveLength(1);
    }
  });
});

describe("Timetable Settings", () => {
  it("never changes the Jummah slot when a slot time is edited", async () => {
    vi.spyOn(settingsService, "fetchTimetableSettings").mockResolvedValue(getDefaultSettings());
    vi.spyOn(facultyService, "fetchFaculty").mockResolvedValue([
      person({ employment_type: "guest" }),
      person({ is_sust_adjunct: true, preferred_slots: [{ day: "Sunday", period_idx: 1 }] }),
    ]);
    wrap(<TimetableSettingsPage />);
    const rules = { name: /Committee Rules & Blocked Slots/i };
    fireEvent.click(await screen.findByRole("tab", rules));
    const select = () => screen.getByTestId("friday-jummah-period-select") as HTMLSelectElement;
    fireEvent.change(select(), { target: { value: "2" } });
    fireEvent.click(screen.getAllByRole("tab")[0]!);
    await screen.findByTestId("slot-times-quick-setup");
    fireEvent.change(screen.getByLabelText("Break after slot"), { target: { value: "4" } });
    fireEvent.click(screen.getByTestId("fill-all-slots-btn"));
    fireEvent.click(screen.getByRole("tab", rules));
    expect(select().value).toBe("2");
    expect(screen.getByTestId("jummah-suggestion")).toBeTruthy();
    expect((await screen.findByTestId("guest-affected-count")).textContent).toBe(
      "2 guests, 1 without slots.",
    );
  });
});

describe("editing a class of the published routine", () => {
  const answer = (...messages: string[]): engine.RoutineRuleCheck => ({
    checked: true,
    ok: messages.length === 0,
    unchecked_classes: 0,
    rules: [
      {
        key: "section_total_gap_violations",
        rule_id: "SEC-11",
        label: "Total Gaps",
        count: messages.length,
        blocking: true,
        details: messages.map((message) => ({ message })),
      },
    ],
  });
  const row = held("Sunday", 1, { batch: "CE", section: "A", teacher_code: "T", teacher_codes: ["T"] });
  const form = (onSubmit: () => Promise<void>) => {
    vi.spyOn(coursesService, "fetchCatalogCourses").mockResolvedValue({ live: true, courses: [] });
    vi.spyOn(facultyService, "fetchFaculty").mockResolvedValue([person()]);
    vi.spyOn(roomsService, "fetchRooms").mockResolvedValue([]);
    vi.spyOn(batchesService, "fetchSectionPolicies").mockResolvedValue({ live: true, sections: [] });
    vi.spyOn(assignmentsService, "fetchDistributionBoardSnapshot").mockResolvedValue(null);
    vi.spyOn(engineConfig, "fetchBaselineConfigAndBuild").mockResolvedValue({ config: {} } as never);
    return wrap(
      <RoutineSlotForm
        initialValue={row}
        existingRows={[row]}
        ignoreId={row.id}
        settings={{ ...getDefaultSettings(), periods }}
        isSubmitting={false}
        submitLabel="Save Slot"
        onSubmit={onSubmit}
        onCancel={() => {}}
      />,
    );
  };

  it("lists only what the change newly breaks, then lets the admin decide", async () => {
    vi.spyOn(engine, "checkRoutineRules")
      .mockResolvedValueOnce(answer("65-A old"))
      .mockResolvedValueOnce(answer("65-A old", "CE-A new"));
    const onSubmit = vi.fn(async () => {});
    form(onSubmit);
    fireEvent.click(await screen.findByRole("button", { name: "Save Slot" }));
    const warning = await screen.findByTestId("routine-slot-rule-warning");
    expect(warning.textContent).toContain("Total Gaps: CE-A new");
    expect(warning.textContent).not.toContain("old");
    expect(onSubmit).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Save Anyway" }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
  });

  it("says so when the rules could not be checked", async () => {
    vi.spyOn(engine, "checkRoutineRules").mockRejectedValue(new Error("Engine is asleep"));
    const onSubmit = vi.fn(async () => {});
    form(onSubmit);
    fireEvent.click(await screen.findByRole("button", { name: "Save Slot" }));
    expect((await screen.findByTestId("routine-slot-rule-warning")).textContent).toContain(
      "could not be checked",
    );
    expect(onSubmit).not.toHaveBeenCalled();
  });
});

describe("solver result", () => {
  const diagnostics = (over: Partial<SolverOutcomeDiagnostics>): SolverOutcomeDiagnostics => ({
    outcome: "FEASIBLE",
    raw_status: "",
    termination_reason: "",
    proven_infeasible: false,
    conflicts: [],
    ...over,
  });

  it("explains a routine stopped by the final check", () => {
    wrap(<SolverDiagnosticsPanel diagnostics={diagnostics({ outcome: "RULE_CHECK_FAILED" })} />);
    expect(screen.getByRole("alert").textContent).toContain("No Excel file was saved");
  });

  it("gives the reason of every allowed exception", () => {
    wrap(
      <SolverDiagnosticsPanel
        diagnostics={diagnostics({
          soft_metrics: {
            released_preferences: [{ preference: "targets", count: 2, proven: false }],
            preferred_slot_overflow: [
              { teacher: "T", classes_outside: 2, must_overflow: 2, slots: ["Sunday 4", "Sunday 5"] },
            ],
            short_teaching_days_allowed: [{ teacher: "U", days: ["Monday"], min_required: 2 }],
          },
        })}
      />,
    );
    const text = screen.getByTestId("scorecard-exceptions").textContent ?? "";
    expect(text).toContain("time ran out");
    expect(text).toContain("Sunday 4, Sunday 5");
    expect(text).toContain("Monday");
  });
});
