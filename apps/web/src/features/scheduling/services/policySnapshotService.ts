import {
  COMMITTEE_RULE_DEFAULTS,
  DAILY_LOAD_DEFAULTS,
  readCommitteeRules,
  readDailyLoad,
  type CommitteeRulePolicy,
  type DailyLoadPolicy,
} from "@/features/scheduling/services/committeeRulePolicy";
import { isSupabaseConfigured, supabase } from "@/services/supabase";

export interface AdjunctDayBandsConfig {
  two_courses_max_days: number;
  three_courses_min_days: number;
  three_courses_max_days: number;
  four_plus_courses_min_days: number;
  four_plus_courses_max_days: number;
}

export interface PolicySnapshotPayload
  extends CommitteeRulePolicy,
    DailyLoadPolicy {
  allow_online_slot: boolean;
  friday_no_p4: boolean;
  auto_resolve_undeclared_off_days: boolean;
  faculty_preference_weight: number;
  sust_adjunct_single_half_day: boolean;
  sust_adjunct_max_gap: number;
  low_credit_cse_theory_consecutive: boolean;
  three_credit_theory_spread: boolean;
  guest_pending_availability_mode?: "strict_whitelist" | "open_until_declared";
  consecutive_theory_course_codes?: string[];
  adjunct_day_bands: AdjunctDayBandsConfig;
  [key: string]: unknown;
}

export interface PolicySnapshotRecord {
  id: string;
  scheduling_scope_id: string | null;
  revision_id: string | null;
  label: string;
  version: number;
  is_active: boolean;
  schema_version: number;
  default_section_weekend: [string, string];
  batch_max_off_day_spread: number;
  max_section_internal_gap: number;
  allow_sessional_across_break: boolean;
  physics_lab_course_codes: string[];
  policy_payload: PolicySnapshotPayload;
  policy_hash: string;
  created_by: string | null;
  created_at: string;
}

export interface SavePolicySnapshotInput {
  scopeId?: string | null;
  label: string;
  defaultSectionWeekend: [string, string];
  batchMaxOffDaySpread: number;
  maxSectionInternalGap: number;
  allowSessionalAcrossBreak: boolean;
  policyPayload: PolicySnapshotPayload;
}

export const DEFAULT_POLICY_SNAPSHOT_FORM: SavePolicySnapshotInput = {
  scopeId: null,
  label: "Committee Policy Snapshot",
  defaultSectionWeekend: ["Friday", "Saturday"],
  batchMaxOffDaySpread: 1,
  maxSectionInternalGap: 1,
  allowSessionalAcrossBreak: false, // CRS-01 explicit opt-in default false
  policyPayload: {
    allow_online_slot: false,
    friday_no_p4: true,
    auto_resolve_undeclared_off_days: true,
    faculty_preference_weight: 85,
    sust_adjunct_single_half_day: true,
    sust_adjunct_max_gap: 2,
    low_credit_cse_theory_consecutive: true,
    three_credit_theory_spread: true,
    guest_pending_availability_mode: "strict_whitelist",
    consecutive_theory_course_codes: [],
    adjunct_day_bands: {
      two_courses_max_days: 2,
      three_courses_min_days: 3,
      three_courses_max_days: 4,
      four_plus_courses_min_days: 4,
      four_plus_courses_max_days: 5,
    },
    ...DAILY_LOAD_DEFAULTS,
    ...COMMITTEE_RULE_DEFAULTS,
  },
};

function normalizePolicySnapshotRow(
  raw: Record<string, unknown>,
): PolicySnapshotRecord {
  const rawWeekend = Array.isArray(raw.default_section_weekend)
    ? raw.default_section_weekend.map((d) => String(d))
    : ["Friday", "Saturday"];
  const weekend: [string, string] =
    rawWeekend.length === 2
      ? [rawWeekend[0]!, rawWeekend[1]!]
      : ["Friday", "Saturday"];

  const rawPayload =
    raw.policy_payload && typeof raw.policy_payload === "object"
      ? (raw.policy_payload as Record<string, unknown>)
      : {};
  const defaults = DEFAULT_POLICY_SNAPSHOT_FORM.policyPayload;
  const rawBands =
    rawPayload.adjunct_day_bands &&
    typeof rawPayload.adjunct_day_bands === "object"
      ? (rawPayload.adjunct_day_bands as Record<string, unknown>)
      : {};

  return {
    id: String(raw.id),
    scheduling_scope_id: raw.scheduling_scope_id
      ? String(raw.scheduling_scope_id)
      : null,
    revision_id: raw.revision_id ? String(raw.revision_id) : null,
    label: String(raw.label ?? "Committee Policy Snapshot"),
    version: Number(raw.version ?? 1) || 1,
    is_active: raw.is_active !== false,
    schema_version: Number(raw.schema_version ?? 1) || 1,
    default_section_weekend: weekend,
    batch_max_off_day_spread:
      typeof raw.batch_max_off_day_spread === "number"
        ? raw.batch_max_off_day_spread
        : 1,
    max_section_internal_gap:
      typeof raw.max_section_internal_gap === "number"
        ? raw.max_section_internal_gap
        : 1,
    allow_sessional_across_break: Boolean(raw.allow_sessional_across_break),
    physics_lab_course_codes: Array.isArray(raw.physics_lab_course_codes)
      ? raw.physics_lab_course_codes.map((c) => String(c).toUpperCase())
      : [],
    policy_payload: {
      ...rawPayload,
      allow_online_slot: Boolean(
        rawPayload.allow_online_slot ?? defaults.allow_online_slot,
      ),
      friday_no_p4: Boolean(rawPayload.friday_no_p4 ?? defaults.friday_no_p4),
      auto_resolve_undeclared_off_days: Boolean(
        rawPayload.auto_resolve_undeclared_off_days ??
          defaults.auto_resolve_undeclared_off_days,
      ),
      faculty_preference_weight: Number(
        rawPayload.faculty_preference_weight ??
          defaults.faculty_preference_weight,
      ),
      sust_adjunct_single_half_day: Boolean(
        rawPayload.sust_adjunct_single_half_day ??
          defaults.sust_adjunct_single_half_day,
      ),
      sust_adjunct_max_gap: Number(
        rawPayload.sust_adjunct_max_gap ?? defaults.sust_adjunct_max_gap,
      ),
      low_credit_cse_theory_consecutive: Boolean(
        rawPayload.low_credit_cse_theory_consecutive ??
          defaults.low_credit_cse_theory_consecutive,
      ),
      three_credit_theory_spread: Boolean(
        rawPayload.three_credit_theory_spread ??
          defaults.three_credit_theory_spread,
      ),
      guest_pending_availability_mode:
        rawPayload.guest_pending_availability_mode === "open_until_declared"
          ? "open_until_declared"
          : "strict_whitelist",
      consecutive_theory_course_codes: Array.isArray(
        rawPayload.consecutive_theory_course_codes,
      )
        ? rawPayload.consecutive_theory_course_codes.map((c) =>
            String(c).toUpperCase(),
          )
        : [],
      adjunct_day_bands: {
        two_courses_max_days: Number(
          rawBands.two_courses_max_days ??
            defaults.adjunct_day_bands.two_courses_max_days,
        ),
        three_courses_min_days: Number(
          rawBands.three_courses_min_days ??
            defaults.adjunct_day_bands.three_courses_min_days,
        ),
        three_courses_max_days: Number(
          rawBands.three_courses_max_days ??
            defaults.adjunct_day_bands.three_courses_max_days,
        ),
        four_plus_courses_min_days: Number(
          rawBands.four_plus_courses_min_days ??
            defaults.adjunct_day_bands.four_plus_courses_min_days,
        ),
        four_plus_courses_max_days: Number(
          rawBands.four_plus_courses_max_days ??
            defaults.adjunct_day_bands.four_plus_courses_max_days,
        ),
      },
      ...readDailyLoad(rawPayload),
      ...readCommitteeRules(rawPayload),
    },
    policy_hash: String(raw.policy_hash ?? ""),
    created_by: raw.created_by ? String(raw.created_by) : null,
    created_at: String(raw.created_at ?? new Date().toISOString()),
  };
}

export async function readActivePolicySnapshot(
  params: { scopeId?: string | null },
  client: Pick<NonNullable<typeof supabase>, "rpc"> | null = supabase,
): Promise<PolicySnapshotRecord | null> {
  if (!isSupabaseConfigured && client === supabase) return null;
  if (!client) return null;

  const { data, error } = await client.rpc("read_active_policy_snapshot", {
    p_revision_id: null,
    p_scope_id: params.scopeId ?? null,
  });

  if (error) {
    throw new Error(error.message);
  }
  if (!data || typeof data !== "object") return null;
  return normalizePolicySnapshotRow(data as Record<string, unknown>);
}

export async function savePolicySnapshot(
  input: SavePolicySnapshotInput,
  client: Pick<NonNullable<typeof supabase>, "rpc"> | null = supabase,
): Promise<PolicySnapshotRecord> {
  if (!client) {
    throw new Error(
      "Saving policy snapshots requires an authenticated Supabase session.",
    );
  }

  const rpcPayload = {
    p_revision_id: null,
    p_scope_id: input.scopeId ?? null,
    p_label: input.label.trim() || "Committee Policy Snapshot",
    p_default_section_weekend: [...input.defaultSectionWeekend],
    p_batch_max_off_day_spread: input.batchMaxOffDaySpread,
    p_max_section_internal_gap: input.maxSectionInternalGap,
    p_allow_sessional_across_break: Boolean(input.allowSessionalAcrossBreak),
    // Courses owns its Physics Lab mark; the database still expects the field.
    p_physics_lab_course_codes: [],
    p_policy_payload: input.policyPayload,
  };

  const { data, error } = await client.rpc("save_policy_snapshot", rpcPayload);
  if (error) {
    throw new Error(error.message);
  }

  return normalizePolicySnapshotRow(data as Record<string, unknown>);
}
