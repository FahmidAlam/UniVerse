import { describe, expect, it } from "vitest";
import { parseWorksheetRows } from "@/features/routine/services/workbookFacultyScanner";

describe("Course Distribution OOXML row visibility", () => {
  it("omits hidden and zero-height worksheet rows", () => {
    const rows = parseWorksheetRows(
      `<worksheet><sheetData>
        <row r="6" hidden="1"><c r="A6" t="inlineStr"><is><t>Hidden</t></is></c></row>
        <row r="7" ht="0" customHeight="1"><c r="A7" t="inlineStr"><is><t>Zero height</t></is></c></row>
        <row r="8" hidden="true"><c r="A8" t="inlineStr"><is><t>Also hidden</t></is></c></row>
        <row r="9"><c r="A9" t="inlineStr"><is><t>Visible</t></is></c></row>
      </sheetData></worksheet>`,
      [],
    );

    expect(Array.from(rows.keys())).toEqual([9]);
    expect(rows.get(9)?.get(0)).toBe("Visible");
  });
});
