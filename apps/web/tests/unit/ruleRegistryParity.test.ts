import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  POLICY_VIOLATION_KEYS,
  RULES,
  RULE_DOMAINS,
  RULE_ID_PATTERN,
  formatRuleBadge,
  getRuleById,
  getRuleForConflict,
  getRuleForLegacyOrCanonical,
  getRuleForViolationKey,
  getRulesByDomain,
} from "@/core/rules/ruleRegistry";
import { PREVIEW_POLICY_ITEMS } from "@/features/scheduling/data/schedulingPreviewFixtures";
import {
  BLOCKING_VALIDATION_COUNTERS,
  POLICY_VIOLATION_LABELS,
} from "@/features/routine/services/validationGate";

/** Exported by engine/tools/sync_rule_registry.py; pytest checks it against Python. */
const snapshot = JSON.parse(
  fs.readFileSync(
    path.resolve(
      process.cwd(),
      "../../test/fixtures/scheduling_rule_registry_v1.json",
    ),
    "utf8",
  ),
);

function sourceFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(full);
    return /\.tsx?$/.test(entry.name) ? [full] : [];
  });
}

describe("rule registry parity with the engine", () => {
  it("matches the engine export rule for rule", () => {
    expect(RULES).toEqual(snapshot.rules);
    expect(RULE_DOMAINS).toEqual(snapshot.domains);
    expect(POLICY_VIOLATION_KEYS).toEqual(snapshot.policy_violation_keys);
  });

  it("uses well-formed, unique IDs in the domain they name", () => {
    const ids = RULES.map((rule) => rule.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const rule of RULES) {
      expect(rule.id).toMatch(RULE_ID_PATTERN);
      expect(rule.id.split("-")[0]).toBe(rule.domain);
    }
    expect(RULE_DOMAINS.map((d) => d.prefix)).toEqual([
      "CAL",
      "SEC",
      "FAC",
      "CRS",
      "RM",
      "ING",
      "GOV",
    ]);
    for (const { prefix } of RULE_DOMAINS) {
      expect(getRulesByDomain(prefix).length).toBeGreaterThan(0);
    }
  });

  it("labels all 19 committee-policy counters and the 20 blocking counters", () => {
    expect(POLICY_VIOLATION_KEYS).toHaveLength(19);
    expect(Object.keys(POLICY_VIOLATION_LABELS)).toHaveLength(19);
    for (const key of POLICY_VIOLATION_KEYS) {
      expect(getRuleForViolationKey(key)).not.toBeNull();
      expect(POLICY_VIOLATION_LABELS[key]).not.toBe(key);
    }

    expect(BLOCKING_VALIDATION_COUNTERS).toHaveLength(20);
    for (const counter of BLOCKING_VALIDATION_COUNTERS) {
      const rule = getRuleForViolationKey(counter.key);
      expect(rule?.violation_labels[counter.key]).toBe(counter.label);
    }
  });

  it("resolves every committee reference R1–R16, D1–D6 and CD1", () => {
    const refs = [
      ...Array.from({ length: 16 }, (_, i) => `R${i + 1}`),
      ...Array.from({ length: 6 }, (_, i) => `D${i + 1}`),
      "CD1",
    ];
    for (const ref of refs) {
      expect(getRuleForLegacyOrCanonical(ref)).not.toBeNull();
    }
    expect(getRuleForLegacyOrCanonical("R7 / D3")?.id).toBe("FAC-04");
    expect(getRuleForLegacyOrCanonical("FAC-04")?.id).toBe("FAC-04");
    expect(getRuleForLegacyOrCanonical("R99")).toBeNull();
    expect(getRuleById("R7")).toBeNull();
  });

  it("keeps old references in the tooltip and out of the badge text", () => {
    expect(formatRuleBadge("R7")).toEqual({
      code: "FAC-04",
      title: "Permanent Faculty Off-Days",
      tooltip: "Permanent Faculty Off-Days · Ref: R7 / D3",
    });
    expect(formatRuleBadge("FAC-07").tooltip).toBe("Faculty Daily Class Load");
    expect(formatRuleBadge("mystery").code).toBe("mystery");
  });

  it("resolves conflicts from new and older engines", () => {
    expect(
      getRuleForConflict({ rule: "R7", rule_id: "FAC-08", code: "x" })?.id,
    ).toBe("FAC-08");
    expect(getRuleForConflict({ rule: "R10", code: "x" })?.id).toBe("RM-03");
    expect(getRuleForConflict({ rule: "UNKNOWN", code: "x" })).toBeNull();
  });

  it("uses only registered rule IDs across the web source", () => {
    for (const item of PREVIEW_POLICY_ITEMS) {
      expect(getRuleById(item.ruleId)).not.toBeNull();
    }
    const unknown: string[] = [];
    const legacy: string[] = [];
    for (const file of sourceFiles(path.resolve(process.cwd(), "src"))) {
      if (file.includes(`${path.sep}core${path.sep}rules${path.sep}`)) continue;
      if (file.endsWith("RuleBadge.tsx")) continue;
      const text = fs.readFileSync(file, "utf8");
      const rel = path.relative(process.cwd(), file);
      for (const [id] of text.matchAll(/\b(?:CAL|SEC|FAC|CRS|RM|ING|GOV)-\d{2}\b/g)) {
        if (!getRuleById(id)) unknown.push(`${rel}: ${id}`);
      }
      const code = text.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "");
      for (const [id] of code.matchAll(/\b(?:R(?:1[0-6]|[1-9])|D[1-6]|CD1)\b/g)) {
        legacy.push(`${rel}: ${id}`);
      }
    }
    expect(unknown).toEqual([]);
    expect(legacy).toEqual([]);
  });
});
