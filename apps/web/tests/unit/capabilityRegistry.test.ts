import { describe, expect, it } from "vitest";
import {
  CAPABILITY_REGISTRY,
  getCapabilitiesByGroup,
  getCapabilityById,
  getCapabilityByPath,
} from "@/core/capabilities";

describe("admin page list", () => {
  it("has 14 pages with unique names and addresses", () => {
    expect(CAPABILITY_REGISTRY).toHaveLength(14);
    expect(new Set(CAPABILITY_REGISTRY.map((c) => c.id)).size).toBe(14);
    expect(new Set(CAPABILITY_REGISTRY.map((c) => c.path)).size).toBe(14);
  });

  it("keeps the committee rules with the other inputs of the solver", () => {
    expect(getCapabilityByPath("/admin/scheduling")).toMatchObject({
      label: "Committee Rules",
      group: "configuration",
    });
    expect(getCapabilitiesByGroup("operations")).toHaveLength(3);
    expect(getCapabilitiesByGroup("configuration")).toHaveLength(7);
    expect(getCapabilitiesByGroup("directory")).toHaveLength(4);
    expect(getCapabilityById("admin.eligibility")).toBeUndefined();
  });
});
