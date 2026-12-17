import { Link } from "react-router-dom";
import { RuleBadge } from "@/components/ui/RuleBadge";
import {
  creditKey,
  MAX_CLASSES_PER_WEEK,
  type ClassesPerWeekTable,
} from "@/core/utils/classesPerWeek";

const ROWS = [
  { kind: "theory", label: "Theory" },
  { kind: "lab", label: "Lab" },
] as const;

/** How many classes a week each credit gets (CRS-08). */
export function ClassesPerWeekCard({
  table,
  onChange,
}: {
  table: ClassesPerWeekTable;
  onChange: (table: ClassesPerWeekTable) => void;
}) {
  const credits = [
    ...new Set([3, 2, 1.5, 1, ...Object.keys({ ...table.theory, ...table.lab }).map(Number)]),
  ].sort((a, b) => b - a);

  return (
    <section data-testid="classes-per-week-card" className="ledger-card space-y-3 p-5">
      <div>
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-[15px] font-semibold text-[var(--ink-primary)]">Classes per Week</h2>
          <RuleBadge rule="CRS-08" />
        </div>
        <p className="mt-0.5 text-[12.5px] text-[var(--ink-secondary)]">
          How many classes a section gets each week. A course that differs, such as Machine
          Learning, gets its own number on the{" "}
          <Link to="/admin/timetable/courses" className="font-medium text-[var(--accent-brand)]">
            Courses page
          </Link>
          .
        </p>
      </div>
      <div className="overflow-x-auto">
        <table className="border-collapse text-left text-[13px]">
          <thead>
            <tr className="border-b border-[var(--border-subtle)] text-[12px] text-[var(--ink-secondary)]">
              <th className="py-2 pr-6 font-medium">Type</th>
              {credits.map((credit) => (
                <th key={credit} className="py-2 pr-4 font-medium">
                  {credit} {credit === 1 ? "credit" : "credits"}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--border-subtle)]">
            {ROWS.map(({ kind, label }) => (
              <tr key={kind}>
                <th scope="row" className="py-2 pr-6 font-medium text-[var(--ink-primary)]">
                  {label}
                </th>
                {credits.map((credit) => (
                  <td key={credit} className="py-2 pr-4">
                    <select
                      aria-label={`${label}, ${credit} credits: classes per week`}
                      value={table[kind][creditKey(credit)] ?? ""}
                      onChange={(e) => {
                        const row = { ...table[kind] };
                        if (e.target.value) row[creditKey(credit)] = Number(e.target.value);
                        else delete row[creditKey(credit)];
                        onChange({ ...table, [kind]: row });
                      }}
                      className="font-mono-tabular h-[34px] w-[72px] rounded-[var(--r-control)] border border-[var(--border-control)] bg-[var(--bg-elevated)] px-2 text-[13px] text-[var(--ink-primary)] focus:border-[var(--accent-brand)]"
                    >
                      <option value="">–</option>
                      {Array.from({ length: MAX_CLASSES_PER_WEEK }, (_, i) => i + 1).map((n) => (
                        <option key={n} value={n}>
                          {n}
                        </option>
                      ))}
                    </select>
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
