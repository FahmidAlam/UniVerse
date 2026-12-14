import { ClockTime } from "@/core/utils/clockTime";
import { normalizeCourseCode } from "@/core/utils/courseCode";
import { resolveBreakColumnLayout } from "@/core/utils/breakPolicy";
import { parseRoomPoolOverride } from "@/features/routine/services/workbookCourseScanner";
import {
  fetchSectionPolicies,
  type SectionPolicyRecord,
} from "@/features/admin/services/batchesService";
import {
  fetchCatalogCourses,
  type CatalogCourseRecord,
} from "@/features/admin/services/coursesService";
import {
  fetchEligibilityRecords,
  type CourseEligibilityRecord,
} from "@/features/admin/services/eligibilityService";
import {
  fetchFaculty,
  isFacultyExtendedSchemaLive,
  type TimetableFacultyRecord,
} from "@/features/admin/services/facultyService";
import {
  fetchRooms,
  inferRoomPoolRole,
  isRoomExtendedSchemaLive,
  type TimetableRoomRecord,
} from "@/features/admin/services/roomsService";
import {
  ensureSolverSafePeriods,
  fetchTimetableSettings,
  resolveEffectiveFridayJummahPeriod,
  syncFridayJummahBlock,
  type TimetableSettingsRecord,
} from "@/features/admin/services/settingsService";
import {
  DEFAULT_POLICY_SNAPSHOT_FORM,
  readActivePolicySnapshot,
  type PolicySnapshotRecord,
} from "@/features/scheduling/services/policySnapshotService";
import type {
  BaselineConfigCounts,
  EngineConfigPayload,
  GateCPreflightSummary,
} from "@/features/routine/types";
import { isSupabaseConfigured, supabase } from "@/services/supabase";

export interface AssembledEngineConfig {
  config: EngineConfigPayload;
  configJson: string;
  baselineCounts: BaselineConfigCounts;
  gateCSummary: GateCPreflightSummary;
  settings: TimetableSettingsRecord;
}

/**
 * Pure assembly matching Flutter `TimetableConfigService.buildEngineConfig()`:
 * - Emits strictly baseline columns when `includeGateCFields` is omitted/false
 *   (ensuring 100% pre-migration backward compatibility).
 * - When `includeGateCFields` is true, forwards Stage 5A extended fields +
 *   optional `policySnapshot`, `sectionPolicies`, and `catalogCourses`.
 * - Normalizes `periods` via `ensureSolverSafePeriods` + `ClockTime.toHm`.
 */
export function assembleEngineConfigFromRecords({
  rooms,
  faculty,
  eligibility,
  settings,
  hasSettings,
  includeGateCFields = false,
  policySnapshot = null,
  sectionPolicies = [],
  catalogCourses = [],
}: {
  rooms: readonly TimetableRoomRecord[];
  faculty: readonly TimetableFacultyRecord[];
  eligibility: readonly CourseEligibilityRecord[];
  settings: TimetableSettingsRecord;
  hasSettings: boolean;
  includeGateCFields?: boolean;
  policySnapshot?: PolicySnapshotRecord | null;
  sectionPolicies?: readonly SectionPolicyRecord[];
  catalogCourses?: readonly CatalogCourseRecord[];
}): AssembledEngineConfig {
  const activeRooms = rooms.filter((r) => r.is_active);
  const activeFaculty = faculty.filter((f) => f.is_active);
  const activeFacultyAcronyms = new Set(
    activeFaculty.map((f) => f.acronym.trim().toUpperCase()).filter(Boolean),
  );
  const filteredEligibility =
    faculty.length > 0
      ? eligibility.filter((e) =>
          activeFacultyAcronyms.has(e.acronym.trim().toUpperCase()),
        )
      : eligibility;

  const normalizedPeriods = ensureSolverSafePeriods(settings.periods).map(
    (p) => ({
      idx: p.idx,
      label: `${ClockTime.toHm(p.start)}-${ClockTime.toHm(p.end)}`,
      start: ClockTime.toHm(p.start),
      end: ClockTime.toHm(p.end),
      col: p.col,
    }),
  );
  const periodLayout = resolveBreakColumnLayout(normalizedPeriods);

  const activeSectionOverrides = sectionPolicies
    .filter(
      (s) =>
        s.is_active &&
        Array.isArray(s.weekend_override_days) &&
        s.weekend_override_days.length === 2,
    )
    .map((s) => ({
      batch: s.batch,
      section: s.section,
      weekend_days: s.weekend_override_days!,
      calendar_system: s.calendar_system,
    }));

  const mergedPhysicsCodes = Array.from(
    new Set([
      ...(policySnapshot?.physics_lab_course_codes ?? []).map((c) =>
        normalizeCourseCode(c),
      ),
      ...catalogCourses
        .filter(
          (c) =>
            c.is_active &&
            (c.is_physics_lab ||
              parseRoomPoolOverride(c.notes) === "physics_lab"),
        )
        .map((c) => normalizeCourseCode(c.code)),
    ].filter(Boolean)),
  ).sort();

  const mergedConsecutiveTheoryCodes = Array.from(
    new Set(
      [
        ...(Array.isArray(policySnapshot?.policy_payload?.consecutive_theory_course_codes)
          ? policySnapshot.policy_payload.consecutive_theory_course_codes.map(
              (c) => normalizeCourseCode(String(c)),
            )
          : []),
        ...catalogCourses
          .filter(
            (c) =>
              c.is_active &&
              c.class_type === "theory" &&
              c.theory_slot_mode === "consecutive_pair",
          )
          .map((c) => normalizeCourseCode(c.code)),
      ].filter(Boolean),
    ),
  ).sort();

  const lowCreditConsecutive =
    settings.low_credit_cse_theory_consecutive !== false;
  const guestPendingMode =
    settings.guest_pending_availability_mode === "open_until_declared"
      ? "open_until_declared"
      : "strict_whitelist";

  const fridayJummahPeriod = resolveEffectiveFridayJummahPeriod(settings);
  const syncedBlockedPeriods = syncFridayJummahBlock(
    fridayJummahPeriod,
    settings.blocked_periods,
  );
  const regularPeriodCount = periodLayout.periods.filter(
    (p) => !settings.online_periods.includes(p.idx),
  ).length;
  const effectiveDailySlotCount =
    policySnapshot?.policy_payload?.daily_slot_count ??
    (regularPeriodCount === 6 ? 6 : 7);
  const effectivePolicyPayload = policySnapshot
    ? {
        ...policySnapshot.policy_payload,
        schema_version: policySnapshot.schema_version ?? 1,
        default_section_weekend: policySnapshot.default_section_weekend,
        section_weekend_overrides: activeSectionOverrides,
        batch_max_off_day_spread: policySnapshot.batch_max_off_day_spread,
        max_section_internal_gap: policySnapshot.max_section_internal_gap,
        allow_sessional_across_break:
          policySnapshot.allow_sessional_across_break,
        physics_lab_course_codes: mergedPhysicsCodes,
        friday_jummah_period: fridayJummahPeriod,
        friday_no_p4: fridayJummahPeriod === 4,
        allow_theory_in_cse_labs: Boolean(settings.allow_theory_in_cse_labs),
        low_credit_cse_theory_consecutive: lowCreditConsecutive,
        guest_pending_availability_mode: guestPendingMode,
        consecutive_theory_course_codes: mergedConsecutiveTheoryCodes,
      }
    : {
        ...DEFAULT_POLICY_SNAPSHOT_FORM.policyPayload,
        daily_slot_count: effectiveDailySlotCount,
        allow_online_slot: Boolean(settings.allow_online_periods),
        schema_version: 1,
        default_section_weekend: [
          ...DEFAULT_POLICY_SNAPSHOT_FORM.defaultSectionWeekend,
        ],
        section_weekend_overrides: activeSectionOverrides,
        batch_max_off_day_spread:
          DEFAULT_POLICY_SNAPSHOT_FORM.batchMaxOffDaySpread,
        max_section_internal_gap:
          DEFAULT_POLICY_SNAPSHOT_FORM.maxSectionInternalGap,
        allow_sessional_across_break:
          DEFAULT_POLICY_SNAPSHOT_FORM.allowSessionalAcrossBreak,
        physics_lab_course_codes: mergedPhysicsCodes,
        friday_jummah_period: fridayJummahPeriod,
        friday_no_p4: fridayJummahPeriod === 4,
        allow_theory_in_cse_labs: Boolean(settings.allow_theory_in_cse_labs),
        low_credit_cse_theory_consecutive: lowCreditConsecutive,
        guest_pending_availability_mode: guestPendingMode,
        consecutive_theory_course_codes: mergedConsecutiveTheoryCodes,
      };

  const config: EngineConfigPayload = {
    break_after_period: periodLayout.breakAfterPeriod,
    break_col: periodLayout.breakCol,
    friday_jummah_period: fridayJummahPeriod,
    schedule_external_cohorts: Boolean(settings.schedule_external_cohorts),
    allow_theory_in_cse_labs: Boolean(settings.allow_theory_in_cse_labs),
    low_credit_cse_theory_consecutive: lowCreditConsecutive,
    guest_pending_availability_mode: guestPendingMode,
    ...(mergedConsecutiveTheoryCodes.length > 0
      ? { consecutive_theory_course_codes: mergedConsecutiveTheoryCodes }
      : {}),
    rooms: activeRooms.map((r) => ({
      name: r.name,
      is_lab: r.is_lab,
      is_gallery: r.is_gallery,
      ...(r.capacity !== null && r.capacity !== undefined
        ? { capacity: r.capacity }
        : {}),
      ...(includeGateCFields
        ? {
            room_pool_role: inferRoomPoolRole(r),
            available_slots: [...(r.available_slots ?? [])],
            booked_slots: [...(r.booked_slots ?? [])],
            unavailable_days: [...(r.unavailable_days ?? [])],
            calendar_pool: r.calendar_pool ?? "all",
          }
        : {}),
    })),
    teachers: activeFaculty.map((f) => ({
      acronym: f.acronym,
      full_name: f.full_name,
      dept: f.dept,
      off_days: [...f.off_days],
      ...(includeGateCFields
        ? {
            employment_type: f.employment_type ?? "permanent",
            allow_three_off_days: Boolean(f.allow_three_off_days),
            is_sust_adjunct: Boolean(f.is_sust_adjunct),
            external_blocked_slots: [...(f.external_blocked_slots ?? [])],
            available_slots: [...(f.available_slots ?? [])],
            preferred_slots: [...(f.preferred_slots ?? [])],
            avoided_slots: [...(f.avoided_slots ?? [])],
            preferred_slots_mode: f.preferred_slots_mode ?? "soft",
            pending_availability_mode: f.pending_availability_mode ?? "inherit",
          }
        : {}),
    })),
    eligibility: filteredEligibility.map((e) => ({
      acronym: e.acronym.trim().toUpperCase(),
      course_code: normalizeCourseCode(e.course_code),
      eligible: e.is_eligible,
      priority: e.priority,
      preferred_sections: [...(e.preferred_sections ?? [])],
      section_constraint_mode: e.section_constraint_mode ?? "none",
    })),
    ...(settings.working_days.length > 0
      ? { days: [...settings.working_days] }
      : {}),
    ...(includeGateCFields
      ? {
          policy_snapshot: effectivePolicyPayload,
        }
      : {}),
    ...(includeGateCFields && sectionPolicies.length > 0
      ? {
          sections: sectionPolicies
            .filter((s) => s.is_active)
            .map((s) => ({
              batch: s.batch,
              section: s.section,
              calendar_system: s.calendar_system,
              weekend_override_days: s.weekend_override_days,
              student_count: s.student_count,
            })),
        }
      : {}),
    ...(includeGateCFields && catalogCourses.length > 0
      ? {
          courses: catalogCourses
            .filter((c) => c.is_active)
            .map((c) => ({
              code: normalizeCourseCode(c.code),
              title: c.title,
              dept_code: c.dept_code,
              credit: c.credit,
              class_type: c.class_type,
              is_service: c.is_service,
              is_physics_lab: c.is_physics_lab,
              default_weekly_sessions: c.default_weekly_sessions,
              theory_slot_mode: c.theory_slot_mode ?? "default",
              notes: c.notes,
            })),
        }
      : {}),
    settings: {
      semester_label: settings.semester_label,
      periods: periodLayout.periods,
      break_after_period: periodLayout.breakAfterPeriod,
      break_col: periodLayout.breakCol,
      weeks_in_term: settings.weeks_in_term,
      ...(settings.fixed_sessions_per_week !== null &&
      settings.fixed_sessions_per_week > 0
        ? { fixed_sessions_per_week: settings.fixed_sessions_per_week }
        : {}),
      blocked_periods: syncedBlockedPeriods,
      online_periods: [...settings.online_periods],
      allow_online_periods: settings.allow_online_periods,
      excluded_periods: [...settings.excluded_periods],
      semester_map: { ...settings.semester_map },
      friday_no_p4: fridayJummahPeriod === 4,
      friday_jummah_period: fridayJummahPeriod,
      service_scope: settings.service_scope,
      schedule_external_cohorts: Boolean(settings.schedule_external_cohorts),
      allow_theory_in_cse_labs: Boolean(settings.allow_theory_in_cse_labs),
      low_credit_cse_theory_consecutive: lowCreditConsecutive,
      guest_pending_availability_mode: guestPendingMode,
      weights: { ...settings.weights },
    },
  };

  const gateCSummary: GateCPreflightSummary = {
    policySnapshotActive: Boolean(includeGateCFields && policySnapshot),
    policyLabel: policySnapshot?.label ?? null,
    policyHash: policySnapshot?.policy_hash ?? null,
    defaultSectionWeekend: policySnapshot?.default_section_weekend ?? [
      "Friday",
      "Saturday",
    ],
    sectionOverrideCount: activeSectionOverrides.length,
    allowSessionalAcrossBreak: Boolean(
      policySnapshot?.allow_sessional_across_break,
    ),
    physicsLabCourseCount: mergedPhysicsCodes.length,
    catalogCoursesCount: catalogCourses.filter((c) => c.is_active).length,
    sectionPoliciesCount: sectionPolicies.filter((s) => s.is_active).length,
  };

  return {
    config,
    configJson: JSON.stringify(config),
    baselineCounts: {
      rooms: rooms.length,
      activeRooms: activeRooms.length,
      faculty: faculty.length,
      activeFaculty: activeFaculty.length,
      eligibility: eligibility.length,
      hasSettings,
    },
    gateCSummary,
    settings,
  };
}

export async function fetchBaselineConfigAndBuild(
  isDevPreview: boolean,
): Promise<AssembledEngineConfig> {
  if (isDevPreview || !isSupabaseConfigured || !supabase) {
    const [rooms, faculty, eligibility, settings, coursesRes, sectionsRes] =
      await Promise.all([
        fetchRooms(true),
        fetchFaculty(true),
        fetchEligibilityRecords(true),
        fetchTimetableSettings(true),
        fetchCatalogCourses(true),
        fetchSectionPolicies(true),
      ]);
    const previewSnapshot: PolicySnapshotRecord = {
      id: "preview-policy-snapshot",
      scheduling_scope_id: null,
      revision_id: null,
      label: DEFAULT_POLICY_SNAPSHOT_FORM.label,
      version: 1,
      is_active: true,
      schema_version: 1,
      default_section_weekend: DEFAULT_POLICY_SNAPSHOT_FORM.defaultSectionWeekend,
      batch_max_off_day_spread: DEFAULT_POLICY_SNAPSHOT_FORM.batchMaxOffDaySpread,
      max_section_internal_gap: DEFAULT_POLICY_SNAPSHOT_FORM.maxSectionInternalGap,
      allow_sessional_across_break:
        DEFAULT_POLICY_SNAPSHOT_FORM.allowSessionalAcrossBreak,
      physics_lab_course_codes:
        DEFAULT_POLICY_SNAPSHOT_FORM.physicsLabCourseCodes,
      policy_payload: DEFAULT_POLICY_SNAPSHOT_FORM.policyPayload,
      policy_hash: "dev-preview-policy",
      created_by: null,
      created_at: new Date().toISOString(),
    };
    return assembleEngineConfigFromRecords({
      rooms,
      faculty,
      eligibility,
      settings,
      hasSettings: true,
      includeGateCFields: true,
      policySnapshot: previewSnapshot,
      sectionPolicies: sectionsRes.sections,
      catalogCourses: coursesRes.courses,
    });
  }

  const [
    rooms,
    faculty,
    eligibilityRecords,
    settingsExistsResp,
    settingsObj,
    facultyExt,
    roomsExt,
    coursesRes,
    sectionsRes,
    policySnap,
  ] = await Promise.all([
    fetchRooms(false),
    fetchFaculty(false),
    fetchEligibilityRecords(false),
    supabase
      .from("timetable_settings")
      .select("id")
      .eq("id", 1)
      .maybeSingle(),
    fetchTimetableSettings(false),
    isFacultyExtendedSchemaLive(false).catch(() => false),
    isRoomExtendedSchemaLive(false).catch(() => false),
    fetchCatalogCourses(false).catch(() => ({ live: false, courses: [] })),
    fetchSectionPolicies(false).catch(() => ({ live: false, sections: [] })),
    readActivePolicySnapshot({}).catch(() => null),
  ]);

  if (settingsExistsResp.error) {
    throw new Error(`timetable_settings: ${settingsExistsResp.error.message}`);
  }

  return assembleEngineConfigFromRecords({
    rooms,
    faculty,
    eligibility: eligibilityRecords,
    settings: settingsObj,
    hasSettings: settingsExistsResp.data !== null,
    includeGateCFields: facultyExt || roomsExt || Boolean(policySnap),
    policySnapshot: policySnap,
    sectionPolicies: sectionsRes.sections,
    catalogCourses: coursesRes.courses,
  });
}
