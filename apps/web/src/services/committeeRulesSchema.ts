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

export const COMMITTEE_RULES_LOCKED_REASON =
  "Available after the committee rules database update (20261217000000) is applied.";

const RECHECK_MS = 60_000;
let known: { live: boolean; checkedAt: number } | null = null;

/** False means "not there yet": saving then leaves the new fields out. */
export async function isCommitteeRulesSchemaLive(
  isDevPreview = false,
): Promise<boolean> {
  if (isDevPreview || !isSupabaseConfigured || !supabase) return true;
  if (known && (known.live || Date.now() - known.checkedAt < RECHECK_MS)) {
    return known.live;
  }
  let live = false;
  try {
    const { data, error } = await supabase
      .from("section_policies")
      .select(`id, ${COMMITTEE_RULE_COLUMNS.section_policies}`)
      .limit(1);
    live = !error && Array.isArray(data);
  } catch {
    live = false;
  }
  known = { live, checkedAt: Date.now() };
  return live;
}

export function resetCommitteeRulesSchemaCache(): void {
  known = null;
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
