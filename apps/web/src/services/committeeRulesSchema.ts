import { useQuery } from "@tanstack/react-query";
import { isSupabaseConfigured, supabase } from "@/services/supabase";

/**
 * Columns added by `20261217000000_routine_committee_rules.sql`. They arrive
 * together in one transaction, so a single check answers for all of them.
 */
export const COMMITTEE_RULE_COLUMNS = {
  section_policies: "avoid_days, avoid_day_rank",
  catalog_courses: "fixed_rooms, lab_layout, is_special",
  timetable_faculty: 
    "max_classes_per_day, employment_type_confirmed, employment_dept, education_dept, education_degree, education_institution, to_be_appointed",
} as const;

/** Columns added by `20261219000000_section_days_off_and_room_rules.sql`, also all together. */
export const ROOM_RULE_COLUMNS = {
  section_policies: "required_off_days",
  timetable_faculty: "required_rooms_theory, required_rooms_lab",
  timetable_rooms: "excluded_batches_theory, excluded_batches_lab",
} as const;

export const ROOM_RULES_LOCKED_REASON =
  "Available after the days off and room rules database update (20261219000000) is applied.";

export const COMMITTEE_RULES_LOCKED_REASON =
  "Available after the committee rules database update (20261217000000) is applied.";

const RECHECK_MS = 60_000;
const known = new Map<string, { live: boolean; checkedAt: number }>();

/** One small read of `section_policies`, which every one of these updates extends. */
async function sectionColumnsExist(columns: string, isDevPreview: boolean): Promise<boolean> {
  if (isDevPreview || !isSupabaseConfigured || !supabase) return true;
  const last = known.get(columns);
  if (last && (last.live || Date.now() - last.checkedAt < RECHECK_MS)) {
    return last.live;
  }
  let live = false;
  try {
    const { data, error } = await supabase
      .from("section_policies")
      .select(`id, ${columns}`)
      .limit(1);
    live = !error && Array.isArray(data);
  } catch {
    live = false;
  }
  known.set(columns, { live, checkedAt: Date.now() });
  return live;
}

/** False means "not there yet": saving then leaves the new fields out. */
export function isCommitteeRulesSchemaLive(isDevPreview = false): Promise<boolean> {
  return sectionColumnsExist(COMMITTEE_RULE_COLUMNS.section_policies, isDevPreview);
}

/** The same for the days off and room rules. */
export function isRoomRulesSchemaLive(isDevPreview = false): Promise<boolean> {
  return sectionColumnsExist(ROOM_RULE_COLUMNS.section_policies, isDevPreview);
}

export function resetCommitteeRulesSchemaCache(): void {
  known.clear();
}

/** `columns`, plus the room rule columns of `table` when they exist. */
export function withRoomRuleColumns(
  columns: string,
  table: keyof typeof ROOM_RULE_COLUMNS,
  live: boolean,
): string {
  return live ? `${columns}, ${ROOM_RULE_COLUMNS[table]}` : columns;
}

/** Trimmed, upper case, each name once, in the order given. */
export function cleanNameList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return Array.from(
    new Set(raw.map((v) => String(v).trim().toUpperCase()).filter(Boolean)),
  );
}

/** `columns`, plus the committee rule columns of `table` when they exist. */
export function withCommitteeColumns(
  columns: string,
  table: keyof typeof COMMITTEE_RULE_COLUMNS,
  live: boolean,
): string {
  return live ? `${columns}, ${COMMITTEE_RULE_COLUMNS[table]}` : columns;
}

/** For controls: undefined while checking, then whether the new fields can be saved. */
export function useCommitteeRulesSchema(isDevPreview: boolean): boolean | undefined {
  return useQuery({
    queryKey: ["committee-rules-schema", isDevPreview],
    queryFn: () => isCommitteeRulesSchemaLive(isDevPreview),
    staleTime: RECHECK_MS,
    retry: false,
  }).data;
}

export function useRoomRulesSchema(isDevPreview: boolean): boolean | undefined {
  return useQuery({
    queryKey: ["room-rules-schema", isDevPreview],
    queryFn: () => isRoomRulesSchemaLive(isDevPreview),
    staleTime: RECHECK_MS,
    retry: false,
  }).data;
}
