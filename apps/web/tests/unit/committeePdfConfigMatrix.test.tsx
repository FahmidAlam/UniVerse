import { useState } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MotionConfig } from "motion/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/Tooltip";
import { ThemeProvider } from "@/shared/theme/ThemeProvider";
import {
  DaySlotMatrixPicker,
  parseQuickFillSlotTokens,
  type SlotMatrixEntry,
} from "@/features/admin/components/DaySlotMatrixPicker";
import { ManageFacultyPage } from "@/features/admin/pages/ManageFacultyPage";
import { ManageRoomsPage } from "@/features/admin/pages/ManageRoomsPage";
import { ManageCoursesPage } from "@/features/admin/pages/StagedCoursesReferencePage";
import { TimetableSettingsPage } from "@/features/admin/pages/TimetableSettingsPage";
import * as coursesService from "@/features/admin/services/coursesService";
import * as facultyService from "@/features/admin/services/facultyService";
import * as roomsService from "@/features/admin/services/roomsService";
import * as settingsService from "@/features/admin/services/settingsService";
import { GenerateRoutineTab } from "@/features/routine/components/GenerateRoutineTab";
import { assembleEngineConfigFromRecords } from "@/features/routine/services/buildEngineConfig";
import {
  classifyScannedCourses,
  encodeRoomPoolOverrideNote,
  encodeTheorySlotModeNote,
  parseRoomPoolOverride,
  parseTheorySlotMode,
  recommendedWeeklySessionsForCourse,
} from "@/features/routine/services/workbookCourseScanner";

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
});

afterEach(async () => {
  cleanup();
  vi.restoreAllMocks();
  await settingsService.saveTimetableSettings(
    settingsService.getDefaultSettings(),
    true,
  );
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

describe("Committee PDF Test Configuration Matrix (Faculty, Rooms, Courses & Settings)", () => {
  it("normalizes and forwards all PDF faculty, room, course, and settings contracts via buildEngineConfig", () => {
    const aicPayload = facultyService.toFullFacultyWritePayload({
      acronym: "aic",
      full_name: "AIC Instructor",
      dept: "CSE",
      off_days: ["Thursday", "Friday"],
      courses: [],
      is_active: true,
      employment_type: "permanent",
      external_blocked_slots: [{ day: "Monday", start: "13:10", end: "16:10" }],
      preferred_slots: [],
      avoided_slots: [],
      preferred_slots_mode: "soft",
    });
    expect(aicPayload.external_blocked_slots).toEqual([
      { day: "Monday", start: "13:10", end: "16:10" },
    ]);

    const sabPayload = facultyService.toFullFacultyWritePayload({
      acronym: "SAB",
      dept: "CSE",
      off_days: ["Friday", "Saturday"],
      courses: [],
      is_active: true,
      employment_type: "permanent",
      avoided_slots: [{ day: "Sunday", period_idx: 1 }],
      preferred_slots_mode: "soft",
    });
    expect(sabPayload.avoided_slots).toEqual([{ day: "Sunday", period_idx: 1 }]);

    const mkhPayload = facultyService.toFullFacultyWritePayload({
      acronym: "MKH",
      dept: "CSE",
      off_days: [],
      courses: [],
      is_active: true,
      employment_type: "adjunct",
      is_sust_adjunct: true,
      preferred_slots: [
        { day: "Tuesday", period_idx: 2 },
        { day: "Tuesday", period_idx: 3 },
        { day: "Saturday", period_idx: 2 },
        { day: "Saturday", period_idx: 3 },
      ],
      preferred_slots_mode: "strict",
    });
    expect(mkhPayload.preferred_slots_mode).toBe("strict");
    expect(mkhPayload.is_sust_adjunct).toBe(true);

    const niPayload = facultyService.toFullFacultyWritePayload({
      acronym: "NI",
      dept: "CE",
      off_days: ["Thursday", "Friday"],
      courses: [],
      is_active: true,
      employment_type: "contractual",
      external_blocked_slots: [
        { day: "Saturday", period_idx: 1 },
        { day: "Saturday", period_idx: 2 },
      ],
    });
    expect(niPayload.employment_type).toBe("contractual");
    expect(facultyService.evaluateR7FacultyPolicy(niPayload).valid).toBe(true);

    const mriPayload = facultyService.toFullFacultyWritePayload({
      acronym: "MRI",
      dept: "EEE",
      off_days: [],
      courses: [],
      is_active: true,
      employment_type: "guest",
      available_slots: [],
      pending_availability_mode: "open_until_declared",
    });
    expect(mriPayload.pending_availability_mode).toBe("open_until_declared");

    const rab111Room = roomsService.toFullRoomWritePayload({
      name: "RAB-111 (LL)",
      building: "RAB",
      is_lab: false,
      is_gallery: false,
      capacity: 50,
      is_active: true,
      unavailable_days: ["Friday", "Saturday"],
      booked_slots: [],
      calendar_pool: "all",
    });
    expect(rab111Room.unavailable_days).toEqual(["Friday", "Saturday"]);

    const rkb106Room = roomsService.toFullRoomWritePayload({
      name: "RKB-106",
      building: "RKB",
      is_lab: false,
      is_gallery: false,
      capacity: 55,
      is_active: true,
      booked_slots: [{ day: "Monday", period_idx: 2 }],
      calendar_pool: "tri_semester",
    });
    expect(rkb106Room.booked_slots).toEqual([{ day: "Monday", period_idx: 2 }]);
    expect(rkb106Room.calendar_pool).toBe("tri_semester");

    // Notes round-trip preserves both [pool:...] and [r13:...] without collision
    const combinedNote = encodeTheorySlotModeNote(
      encodeRoomPoolOverrideNote("Core ML course", "theory"),
      "consecutive_pair",
    );
    expect(parseRoomPoolOverride(combinedNote)).toBe("theory");
    expect(parseTheorySlotMode(combinedNote)).toBe("consecutive_pair");

    const settings: settingsService.TimetableSettingsRecord = {
      ...settingsService.getDefaultSettings(),
      low_credit_cse_theory_consecutive: false,
      guest_pending_availability_mode: "open_until_declared",
    };

    const assembled = assembleEngineConfigFromRecords({
      rooms: [
        { id: "r1", ...rab111Room },
        { id: "r2", ...rkb106Room },
      ],
      faculty: [
        { id: "f1", ...aicPayload },
        { id: "f2", ...sabPayload },
        { id: "f3", ...mkhPayload },
        { id: "f4", ...niPayload },
        { id: "f5", ...mriPayload },
      ],
      eligibility: [],
      settings,
      hasSettings: true,
      includeGateCFields: true,
      catalogCourses: [
        {
          id: "c-ml",
          code: "CSE-4115",
          title: "Machine Learning",
          department_id: null,
          dept_code: "CSE",
          credit: 2.0,
          class_type: "theory",
          is_service: false,
          is_physics_lab: false,
          default_weekly_sessions: 2,
          theory_slot_mode: "consecutive_pair",
          is_active: true,
          notes: null,
          created_at: "",
          updated_at: "",
        },
      ],
    });

    expect(assembled.config.low_credit_cse_theory_consecutive).toBe(false);
    expect(assembled.config.guest_pending_availability_mode).toBe("open_until_declared");
    expect(assembled.config.consecutive_theory_course_codes).toEqual(["CSE-4115"]);
    expect(assembled.config.policy_snapshot?.low_credit_cse_theory_consecutive).toBe(false);
    expect(assembled.config.policy_snapshot?.guest_pending_availability_mode).toBe(
      "open_until_declared",
    );
    expect(assembled.config.rooms[0]?.unavailable_days).toEqual(["Friday", "Saturday"]);
    expect(assembled.config.rooms[1]?.booked_slots).toEqual([{ day: "Monday", period_idx: 2 }]);
    expect(assembled.config.rooms[1]?.calendar_pool).toBe("tri_semester");
    expect(assembled.config.teachers.find((t) => t.acronym === "MKH")?.preferred_slots_mode).toBe(
      "strict",
    );
    expect(assembled.config.teachers.find((t) => t.acronym === "SAB")?.avoided_slots).toEqual([
      { day: "Sunday", period_idx: 1 },
    ]);
    expect(assembled.config.teachers.find((t) => t.acronym === "NI")?.employment_type).toBe(
      "contractual",
    );
    expect(
      assembled.config.teachers.find((t) => t.acronym === "MRI")?.pending_availability_mode,
    ).toBe("open_until_declared");
    expect(assembled.config.courses?.[0]?.theory_slot_mode).toBe("consecutive_pair");
  });

  it("detects missing optional settings columns for safe pre-migration fallback", () => {
    expect(
      settingsService.isMissingLowCreditConsecutiveColumnError({
        code: "42703",
        message: "column timetable_settings.low_credit_cse_theory_consecutive does not exist",
      }),
    ).toBe(true);
    expect(
      settingsService.isMissingGuestPendingModeColumnError({
        code: "PGRST204",
        message: "Could not find the 'guest_pending_availability_mode' column of 'timetable_settings'",
      }),
    ).toBe(true);
  });

  it("renders Contractual category, Pending Guest Mode, Soft/Strict Preferred toggle, and Avoided Slots in ManageFacultyPage", async () => {
    wrap(<ManageFacultyPage />);
    fireEvent.click(await screen.findByRole("button", { name: /Add Faculty/i }));

    // 4 categories including Contractual
    const contractualBtn = await screen.findByTestId("faculty-category-contractual");
    fireEvent.click(contractualBtn);
    expect(await screen.findByTestId("faculty-contractual-info")).toBeTruthy();

    // Guest category shows pending availability mode selector
    fireEvent.click(screen.getByTestId("faculty-category-guest"));
    const pendingSelect = (await screen.findByTestId(
      "faculty-pending-availability-mode",
    )) as HTMLSelectElement;
    fireEvent.change(pendingSelect, { target: { value: "open_until_declared" } });
    expect(pendingSelect.value).toBe("open_until_declared");

    // Universal Preferred (Soft vs Strict) + Avoided + Booked slots pickers
    fireEvent.click(screen.getByTestId("toggle-faculty-preferred-slots"));
    const strictBtn = await screen.findByTestId("preferred-mode-strict");
    fireEvent.click(strictBtn);
    expect(strictBtn.getAttribute("aria-pressed")).toBe("true");

    fireEvent.click(screen.getByTestId("toggle-faculty-avoided-slots"));
    expect(await screen.findByTestId("faculty-avoided-slots")).toBeTruthy();

    fireEvent.click(screen.getByTestId("toggle-faculty-booked-slots"));
    expect(await screen.findByTestId("faculty-external-blocked-slots")).toBeTruthy();
  });

  it("renders Room Booked Slots, Weekday-Only Preset, and Calendar Pool selector in ManageRoomsPage", async () => {
    wrap(<ManageRoomsPage />);
    fireEvent.click(await screen.findByRole("button", { name: /Add Room/i }));

    const poolSelect = (await screen.findByTestId("room-calendar-pool")) as HTMLSelectElement;
    fireEvent.change(poolSelect, { target: { value: "tri_semester" } });
    expect(poolSelect.value).toBe("tri_semester");

    fireEvent.click(screen.getByTestId("room-weekends-off-preset"));
    await waitFor(() => {
      expect(screen.getByTestId("room-unavail-friday").getAttribute("aria-pressed")).toBe("true");
      expect(screen.getByTestId("room-unavail-saturday").getAttribute("aria-pressed")).toBe("true");
    });

    fireEvent.click(screen.getByTestId("toggle-room-booked-slots"));
    expect(await screen.findByTestId("room-booked-slots")).toBeTruthy();
  });

  it("renders 2-Credit Theory Mode & Pending Guest Availability settings in TimetableSettingsPage and GenerateRoutineTab", async () => {
    wrap(<TimetableSettingsPage />);
    fireEvent.click(await screen.findByRole("tab", { name: /Rules|Blocks/i }));

    const singleBtn = await screen.findByTestId("low-credit-theory-single-btn");
    fireEvent.click(singleBtn);
    await waitFor(() => {
      expect(singleBtn.getAttribute("aria-pressed")).toBe("true");
    });

    const openGuestBtn = screen.getByTestId("guest-pending-open-btn");
    fireEvent.click(openGuestBtn);
    await waitFor(() => {
      expect(openGuestBtn.getAttribute("aria-pressed")).toBe("true");
    });

    cleanup();
    wrap(<GenerateRoutineTab onInspectInGrid={vi.fn()} />);
    const genSingleBtn = await screen.findByTestId("generate-r13-single-btn");
    fireEvent.click(genSingleBtn);
    expect(genSingleBtn.getAttribute("aria-pressed")).toBe("true");

    const genOpenBtn = screen.getByTestId("generate-guest-open-btn");
    fireEvent.click(genOpenBtn);
    expect(genOpenBtn.getAttribute("aria-pressed")).toBe("true");
  });

  it("renders per-course R13 Theory Consecutive-Slot Pattern override in ManageCoursesPage", async () => {
    wrap(<ManageCoursesPage />);
    fireEvent.click(await screen.findByTestId("add-catalog-course-btn"));

    const consecBtn = await screen.findByTestId("course-theory-mode-consecutive_pair");
    fireEvent.click(consecBtn);
    expect(consecBtn.getAttribute("aria-pressed")).toBe("true");

    const payload = coursesService.toCatalogCourseWritePayload({
      code: "CSE-4115",
      title: "Machine Learning",
      dept_code: "CSE",
      credit: 2.0,
      class_type: "theory",
      is_service: false,
      is_physics_lab: false,
      default_weekly_sessions: 2,
      theory_slot_mode: "consecutive_pair",
      is_active: true,
    });
    expect(payload.theory_slot_mode).toBe("consecutive_pair");
  });

  it("parses comma-, space-, period-, and range-delimited quick-fill slot lists with range/invalid feedback", () => {
    expect(parseQuickFillSlotTokens("1,2,4,6,7", 7)).toEqual({
      periods: [1, 2, 4, 6, 7],
      invalidTokens: [],
      outOfRangeTokens: [],
    });
    expect(parseQuickFillSlotTokens("1.2.3.4", 7)).toEqual({
      periods: [1, 2, 3, 4],
      invalidTokens: [],
      outOfRangeTokens: [],
    });
    expect(parseQuickFillSlotTokens("3.4", 7)).toEqual({
      periods: [3, 4],
      invalidTokens: [],
      outOfRangeTokens: [],
    });
    expect(parseQuickFillSlotTokens("1.5", 7)).toEqual({
      periods: [1, 5],
      invalidTokens: [],
      outOfRangeTokens: [],
    });
    expect(parseQuickFillSlotTokens("1, 2, 8, 0, abc, P3", 6)).toEqual({
      periods: [1, 2, 3],
      invalidTokens: ["abc"],
      outOfRangeTokens: ["8", "0"],
    });
    expect(parseQuickFillSlotTokens("2-4", 7)).toEqual({
      periods: [2, 3, 4],
      invalidTokens: [],
      outOfRangeTokens: [],
    });
  });

  it("applies Quick Fill on DaySlotMatrixPicker while skipping Friday Jummah and reporting invalid/out-of-range tokens", () => {
    function Harness() {
      const [slots, setSlots] = useState<SlotMatrixEntry[]>([
        { day: "Sunday", period_idx: 7 },
      ]);
      return (
        <DaySlotMatrixPicker
          label="Booked Slots"
          value={slots}
          onChange={setSlots}
          periodCount={7}
          jummahPeriod={4}
          disabledDays={["Thursday"]}
          testId="eee-booked-matrix"
        />
      );
    }

    wrap(<Harness />);
    expect(screen.queryByTestId("eee-booked-matrix-quickfill-bar")).toBeNull();

    fireEvent.click(screen.getByTestId("eee-booked-matrix-quickfill-toggle"));
    const daySelect = screen.getByTestId("eee-booked-matrix-quickfill-day");
    const input = screen.getByTestId("eee-booked-matrix-quickfill-input");

    // Apply dot-separated `1.2.3.4` to Sunday via Set Day (replaces Sunday P7)
    fireEvent.change(daySelect, { target: { value: "Sunday" } });
    fireEvent.change(input, { target: { value: "1.2.3.4" } });
    fireEvent.click(screen.getByTestId("eee-booked-matrix-quickfill-replace"));

    expect(
      screen.getByLabelText("Sunday Period 1").getAttribute("aria-pressed"),
    ).toBe("true");
    expect(
      screen.getByLabelText("Sunday Period 4").getAttribute("aria-pressed"),
    ).toBe("true");
    expect(
      screen.getByLabelText("Sunday Period 7").getAttribute("aria-pressed"),
    ).toBe("false");
    expect(screen.getByTestId("eee-booked-matrix-quickfill-feedback").textContent).toContain(
      "Set Sun P1, P2, P3, P4",
    );

    // Apply `1,2,4,6,7,9,foo` to Friday -> skips Jummah P4, reports out-of-range 9 & invalid foo
    fireEvent.change(daySelect, { target: { value: "Friday" } });
    fireEvent.change(input, { target: { value: "1,2,4,6,7,9,foo" } });
    fireEvent.click(screen.getByTestId("eee-booked-matrix-quickfill-add"));

    const feedback =
      screen.getByTestId("eee-booked-matrix-quickfill-feedback").textContent ?? "";
    expect(feedback).toContain("Added Fri P1, P2, P6, P7");
    expect(feedback).toContain("Skipped Jummah: P4");
    expect(feedback).toContain("Out of range (1–7): 9");
    expect(feedback).toContain("Ignored invalid: foo");
    expect(
      screen.getByLabelText("Friday Period 6").getAttribute("aria-pressed"),
    ).toBe("true");
  });

  it("matches credit-to-weekly-class counts and Physics/EEE lab pool bindings across scanner and buildEngineConfig", () => {
    // Theory: 3cr -> 2, 2cr 1-slot -> 1, 2cr ML consecutive_pair -> 2
    expect(
      recommendedWeeklySessionsForCourse({ credit: 3, classType: "theory" }),
    ).toBe(2);
    expect(
      recommendedWeeklySessionsForCourse({
        credit: 2,
        classType: "theory",
        code: "CSE-3105",
        deptCode: "CSE",
        lowCreditCseTheoryConsecutive: false,
      }),
    ).toBe(1);
    expect(
      recommendedWeeklySessionsForCourse({
        credit: 2,
        classType: "theory",
        code: "CSE-4115",
        deptCode: "CSE",
        theorySlotMode: "consecutive_pair",
        lowCreditCseTheoryConsecutive: false,
      }),
    ).toBe(2);

    // Labs: 1.5cr -> 2, 2cr -> 3, 1cr -> 1
    expect(
      recommendedWeeklySessionsForCourse({ credit: 1.5, classType: "lab" }),
    ).toBe(2);
    expect(
      recommendedWeeklySessionsForCourse({ credit: 2, classType: "lab" }),
    ).toBe(3);
    expect(
      recommendedWeeklySessionsForCourse({ credit: 1, classType: "lab" }),
    ).toBe(1);

    // Scanner routes EEE labs strictly to ecl_lab and Physics labs strictly to physics_lab
    const classified = classifyScannedCourses(
      [
        {
          code: "EEE-1222",
          title: "Electrical Circuits Sessional",
          credit: 1.0,
          conductingDept: "EEE",
          sectionCount: 6,
          serviceOfferingCount: 0,
        },
        {
          code: "PHY-1272",
          title: "Physics Sessional",
          credit: 1.5,
          conductingDept: "EEE",
          sectionCount: 6,
          serviceOfferingCount: 0,
        },
        {
          code: "PHY-1171",
          title: "Physics",
          credit: 3.0,
          conductingDept: "EEE",
          sectionCount: 6,
          serviceOfferingCount: 0,
        },
      ],
      [],
      [],
    );
    expect(classified.find((c) => c.code === "EEE-1222")?.roomPool).toBe("ecl_lab");
    expect(classified.find((c) => c.code === "PHY-1272")?.roomPool).toBe("physics_lab");
    expect(classified.find((c) => c.code === "PHY-1171")?.roomPool).toBe("theory");

    // buildEngineConfig merges [pool:physics_lab] note overrides into physics_lab_course_codes
    const assembled = assembleEngineConfigFromRecords({
      rooms: [],
      faculty: [],
      eligibility: [],
      settings: settingsService.getDefaultSettings(),
      hasSettings: true,
      includeGateCFields: true,
      catalogCourses: [
        {
          id: "c-phy",
          code: "PHY-1272",
          title: "Physics Sessional",
          department_id: null,
          dept_code: "EEE",
          credit: 1.5,
          class_type: "lab",
          is_service: false,
          is_physics_lab: false,
          default_weekly_sessions: 2,
          is_active: true,
          notes: "[pool:physics_lab]",
          created_at: "",
          updated_at: "",
        },
      ],
    });
    expect(assembled.config.policy_snapshot?.physics_lab_course_codes).toContain(
      "PHY-1272",
    );
  });
});
