import { RULE_REGISTRY_SNAPSHOT } from "@/core/rules/ruleRegistry.generated";

/**
 * Canonical scheduling rules, mirrored from `engine/rule_registry.py`.
 * Every rule title, badge and violation label on the web comes from here.
 */
export type RuleDomainPrefix =
  | "CAL"
  | "SEC"
  | "FAC"
  | "CRS"
  | "RM"
  | "ING"
  | "GOV";

export type RuleEnforcement = "hard" | "soft" | "hybrid" | "gate" | "ingest";

export interface RuleDomain {
  prefix: RuleDomainPrefix;
  title: string;
  description: string;
}

export interface CanonicalRule {
  id: string;
  domain: RuleDomainPrefix;
  title: string;
  short_label: string;
  legacy_ids: readonly string[];
  enforcement: RuleEnforcement;
  status: "active" | "deprecated";
  summary: string;
  configurable_at: readonly string[];
  preflight_check_ids: readonly string[];
  conflict_codes: readonly string[];
  violation_keys: readonly string[];
  violation_labels: Readonly<Record<string, string>>;
  soft_metric_keys: readonly string[];
  db_targets: readonly string[];
}

export const RULE_ID_PATTERN = /^(CAL|SEC|FAC|CRS|RM|ING|GOV)-\d{2}$/;

export const RULE_DOMAINS: readonly RuleDomain[] =
  RULE_REGISTRY_SNAPSHOT.domains;

export const RULES: readonly CanonicalRule[] = RULE_REGISTRY_SNAPSHOT.rules;

/** The committee-policy counters reported under `validation.policy_violations`. */
export const POLICY_VIOLATION_KEYS: readonly string[] =
  RULE_REGISTRY_SNAPSHOT.policy_violation_keys;

const LEGACY_PRIMARY_RULE: Readonly<Record<string, string>> =
  RULE_REGISTRY_SNAPSHOT.legacy_primary_rule;

const BY_ID = new Map(RULES.map((rule) => [rule.id, rule]));
const BY_VIOLATION_KEY = new Map(
  RULES.flatMap((rule) => rule.violation_keys.map((key) => [key, rule] as const)),
);
const BY_CONFLICT_CODE = new Map(
  RULES.flatMap((rule) =>
    rule.conflict_codes.map((code) => [code, rule] as const),
  ),
);

export function getRuleById(id: string | null | undefined): CanonicalRule | null {
  return (id && BY_ID.get(id)) || null;
}

export function getRuleForViolationKey(key: string): CanonicalRule | null {
  return BY_VIOLATION_KEY.get(key) ?? null;
}

/** Resolves `FAC-04`, `R7`, `D3`, `FACULTY_DAILY_CAP` or a pair such as `R7 / D3`. */
export function getRuleForLegacyOrCanonical(
  value: string | null | undefined,
): CanonicalRule | null {
  for (const token of (value ?? "").split(/[/,+]/)) {
    const clean = token.trim().toUpperCase();
    if (!clean) continue;
    const match =
      BY_ID.get(clean) ??
      BY_ID.get(LEGACY_PRIMARY_RULE[clean] ?? "") ??
      RULES.find((rule) => rule.legacy_ids.includes(clean));
    if (match) return match;
  }
  return null;
}

/**
 * Resolves the rule behind an engine conflict. Stored runs and older engines
 * carry no `rule_id`, so the conflict code and then the legacy rule are used.
 */
export function getRuleForConflict(conflict: {
  rule?: string | null;
  rule_id?: string | null;
  code?: string | null;
}): CanonicalRule | null {
  const contextual: Readonly<Record<string, readonly string[]>> =
    RULE_REGISTRY_SNAPSHOT.contextual_conflict_codes;
  return (
    getRuleById(conflict.rule_id) ??
    (conflict.code && !(conflict.code in contextual)
      ? (BY_CONFLICT_CODE.get(conflict.code) ?? null)
      : null) ??
    getRuleForLegacyOrCanonical(conflict.rule)
  );
}

export function getRulesByDomain(domain: RuleDomainPrefix): CanonicalRule[] {
  return RULES.filter((rule) => rule.domain === domain);
}

export function getDomain(prefix: RuleDomainPrefix): RuleDomain {
  return RULE_DOMAINS.find((domain) => domain.prefix === prefix)!;
}

/** Committee minute references only; internal engine tags are not shown to people. */
export function committeeReferences(rule: CanonicalRule): string[] {
  return rule.legacy_ids.filter((id) => /^(R|D|CD)\d+$/.test(id));
}

export interface RuleBadgeText {
  code: string;
  title: string;
  /** Tooltip text, e.g. `Permanent Faculty Off-Days · Ref: R7 / D3`. */
  tooltip: string;
}

export function formatRuleBadge(
  value: CanonicalRule | string,
): RuleBadgeText {
  const rule =
    typeof value === "string" ? getRuleForLegacyOrCanonical(value) : value;
  if (!rule) {
    const raw = String(value);
    return { code: raw, title: raw, tooltip: raw };
  }
  const refs = committeeReferences(rule);
  return {
    code: rule.id,
    title: rule.title,
    tooltip: refs.length > 0 ? `${rule.title} · Ref: ${refs.join(" / ")}` : rule.title,
  };
}
