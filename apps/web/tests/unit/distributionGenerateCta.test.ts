import { describe, expect, it } from "vitest";
import {
  createFall2026SampleRows,
  hasCommitteeDraftRows,
} from "@/features/routine/store/distributionDraftStore";

describe("hasCommitteeDraftRows", () => {
  const sample = createFall2026SampleRows(14);

  it("rejects an empty sheet and untouched sample rows", () => {
    expect(hasCommitteeDraftRows([])).toBe(false);
    expect(hasCommitteeDraftRows(sample)).toBe(false);
    expect(hasCommitteeDraftRows(sample.slice(3))).toBe(false);
  });

  it("does not treat a different term length as an edit", () => {
    expect(hasCommitteeDraftRows(createFall2026SampleRows(18))).toBe(false);
  });

  it("accepts a sheet once a sample row is edited or an offering is added", () => {
    expect(
      hasCommitteeDraftRows(
        sample.map((r, i) => (i === 0 ? { ...r, teacher: "XYZ" } : r)),
      ),
    ).toBe(true);
    expect(
      hasCommitteeDraftRows([...sample, { ...sample[0]!, id: "offering-1" }]),
    ).toBe(true);
  });
});
