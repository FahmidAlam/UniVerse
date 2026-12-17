import { afterEach, describe, expect, it, vi } from "vitest";
import {
  isValidConsecutiveWeekendPair,
  toSectionPolicyWritePayload,
} from "@/features/admin/services/batchesService";
import { toCatalogCourseWritePayload } from "@/features/admin/services/coursesService";
import {
  evaluateR7FacultyPolicy,
  toExtendedFacultyWritePayload,
} from "@/features/admin/services/facultyService";
import { toExtendedRoomWritePayload } from "@/features/admin/services/roomsService";
import { getDefaultSettings } from "@/features/admin/services/settingsService";
import { assembleEngineConfigFromRecords } from "@/features/routine/services/buildEngineConfig";
import {
  DEFAULT_POLICY_SNAPSHOT_FORM,
  savePolicySnapshot,
} from "@/features/scheduling/services/policySnapshotService";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("Stage 5A (Gate C) catalogs, PolicySnapshot, preflight & capability unlock", () => {
  it("normalizes a course before it is saved", () => {
    const payload = toCatalogCourseWritePayload({
      code: " phy-1104 ",
      title: " Physics Lab ",
      dept_code: " phy ",
      credit: 1.5,
      class_type: "lab",
      is_service: true,
      is_physics_lab: true,
      default_weekly_sessions: 2,
      is_active: true,
    });
    expect(payload.code).toBe("PHY-1104");
    expect(payload.is_physics_lab).toBe(true);

  });

  it("enforces R1 consecutive 2-day weekend validation (including cyclic Sat+Sun)", () => {
    expect(isValidConsecutiveWeekendPair(["Friday", "Saturday"])).toBe(true);
    expect(isValidConsecutiveWeekendPair(["Saturday", "Sunday"])).toBe(true);
    expect(isValidConsecutiveWeekendPair(["Friday", "Sunday"])).toBe(false);
    expect(isValidConsecutiveWeekendPair(["Friday"])).toBe(false);

    expect(() =>
      toSectionPolicyWritePayload({
        batch: "61",
        section: "A",
        calendar_system: "bi_semester",
        weekend_override_days: ["Friday", "Sunday"],
        student_count: 45,
        is_active: true,
      }),
    ).toThrow(/consecutive/i);

  });

  it("enforces D5 allow_sessional_across_break=false default and forwards RPC parameters cleanly", async () => {
    expect(DEFAULT_POLICY_SNAPSHOT_FORM.allowSessionalAcrossBreak).toBe(false);

    const rpcSpy = vi.fn().mockResolvedValue({
      data: {
        id: "snap-1",
        scheduling_scope_id: null,
        revision_id: "rev-1",
        label: "Stage 5A Baseline",
        version: 1,
        is_active: true,
        schema_version: 1,
        default_section_weekend: ["Friday", "Saturday"],
        batch_max_off_day_spread: 1,
        max_section_internal_gap: 1,
        allow_sessional_across_break: false,
        physics_lab_course_codes: ["PHY-1104"],
        policy_payload: DEFAULT_POLICY_SNAPSHOT_FORM.policyPayload,
        policy_hash: "a".repeat(64),
        created_by: "admin-1",
        created_at: "2026-11-27T00:00:00Z",
      },
      error: null,
    });

    const saved = await savePolicySnapshot(
      {
        ...DEFAULT_POLICY_SNAPSHOT_FORM,
        label: "Stage 5A Baseline",
      },
      { rpc: rpcSpy } as never,
    );
    expect(saved.allow_sessional_across_break).toBe(false);
    expect(rpcSpy).toHaveBeenCalledWith(
      "save_policy_snapshot",
      expect.objectContaining({
        p_revision_id: null,
        p_allow_sessional_across_break: false,
        // Courses owns the Physics Lab mark.
        p_physics_lab_course_codes: [],
      }),
    );

  });

  it("checks days off and keeps available slots of teachers and rooms", () => {
    expect(
      evaluateR7FacultyPolicy({
        employment_type: "permanent",
        off_days: ["Wed", "Thu", "Fri"],
        allow_three_off_days: false,
      }).valid,
    ).toBe(false);
    expect(
      evaluateR7FacultyPolicy({
        employment_type: "permanent",
        off_days: ["Wed", "Thu", "Fri"],
        allow_three_off_days: true,
      }).valid,
    ).toBe(true);

    const extFac = toExtendedFacultyWritePayload({
      acronym: "mrh",
      off_days: [],
      is_active: true,
      courses: ["PHY-1104"],
      employment_type: "guest",
      allow_three_off_days: true, // stripped for non-permanent
      available_slots: [{ day: "Sunday", period_idx: 2 }],
    });
    expect(extFac.allow_three_off_days).toBe(false);
    expect(extFac.available_slots).toEqual([{ day: "Sunday", period_idx: 2 }]);

    const extRoom = toExtendedRoomWritePayload({
      name: "ecl-1",
      is_lab: true,
      is_gallery: false,
      is_active: true,
      available_slots: [{ day: "Monday", period_idx: 1 }],
    });
    expect(extRoom.room_pool_role).toBe("ecl_lab");
    expect(extRoom.available_slots).toHaveLength(1);

  });

  it("includes Gate C fields in assembleEngineConfigFromRecords only when includeGateCFields is true", () => {
    const settings = getDefaultSettings();
    const { config } = assembleEngineConfigFromRecords({
      rooms: [
        {
          id: "r1",
          name: "ECL-1",
          building: "RAB",
          is_lab: true,
          is_gallery: false,
          capacity: 40,
          is_active: true,
          dept: "EEE",
          room_pool_role: "ecl_lab",
          available_slots: [{ day: "Monday", period_idx: 2 }],
        },
      ],
      faculty: [
        {
          id: "f1",
          acronym: "MMH",
          full_name: "Guest Physics",
          dept: "PHY",
          designation: "Guest",
          off_days: [],
          is_active: true,
          courses: ["PHY-1104"],
          employment_type: "guest",
          available_slots: [{ day: "Tuesday", period_idx: 1 }],
        },
      ],
      settings,
      hasSettings: true,
      includeGateCFields: true,
    });

    expect(config.rooms[0]?.room_pool_role).toBe("ecl_lab");
    expect(config.teachers[0]?.employment_type).toBe("guest");
    expect(config.teachers[0]?.available_slots).toEqual([
      { day: "Tuesday", period_idx: 1 },
    ]);
  });
});
