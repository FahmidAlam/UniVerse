import { useMemo, useState } from "react";
import { Sankey, type SankeyLinkProps, type SankeyNodeProps } from "recharts";
import { ChartContainer } from "@/components/ui/ChartContainer";
import { ChoiceGroup } from "@/components/ui/ChoiceGroup";
import type {
  ClassOwner,
  RoomFlowLink,
  RoomUse,
  RoomUseRow,
} from "@/features/admin/services/roomUse";

const OWNERS: ReadonlyArray<{ id: ClassOwner; label: string; color: string }> = [
  { id: "bi", label: "Bi-semester", color: "var(--chart-1)" },
  { id: "tri", label: "Tri-semester", color: "var(--chart-4)" },
];
const colorOf = (owner: ClassOwner) => OWNERS.find((o) => o.id === owner)!.color;

const classes = (n: number) =>
  `${n.toLocaleString("en")} ${n === 1 ? "class" : "classes"}`;

const READOUT =
  "min-h-[36px] rounded-[var(--r-control)] bg-[var(--bg-surface)] px-3 py-2 text-[12.5px] text-[var(--ink-secondary)]";
const VALUE = "font-mono-tabular font-semibold text-[var(--ink-primary)]";

function FlowChart({ use }: { use: RoomUse }) {
  const [linkAt, setLinkAt] = useState<number | null>(null);
  const [nodeAt, setNodeAt] = useState<number | null>(null);
  // Recharts writes positions into its data, so it gets its own copy.
  const data = useMemo(
    () => ({
      nodes: use.nodes.map(({ name }) => ({ name })),
      links: use.links.map(({ source, target, value }) => ({ source, target, value })),
    }),
    [use],
  );
  const link = linkAt === null ? null : use.links[linkAt];
  const node = nodeAt === null ? null : use.nodes[nodeAt];
  const lit = (l: RoomFlowLink, i: number) =>
    linkAt !== null
      ? linkAt === i
      : nodeAt === null || l.source === nodeAt || l.target === nodeAt;

  const renderNode = ({ x, y, width, height, index }: SankeyNodeProps) => {
    const n = use.nodes[index]!;
    const left = n.side === "class";
    const middle = y + height / 2;
    const hit = Math.max(height, 24);
    return (
      <g
        key={n.name}
        onPointerEnter={() => setNodeAt(index)}
        onPointerLeave={() => setNodeAt(null)}
      >
        <rect
          x={left ? x - 138 : x}
          y={middle - hit / 2}
          width={width + 138}
          height={hit}
          fill="transparent"
        />
        <rect
          x={x}
          y={y}
          width={width}
          height={Math.max(height, 2)}
          rx={2}
          fill={n.owner ? colorOf(n.owner) : "var(--ink-secondary)"}
        />
        <text
          x={left ? x - 8 : x + width + 8}
          y={middle}
          textAnchor={left ? "end" : "start"}
          dominantBaseline="central"
          fontSize={12}
          fill="var(--ink-primary)"
        >
          {n.name}
          <tspan dx={6} fontWeight={600} fill="var(--ink-secondary)">
            {n.classes}
          </tspan>
        </text>
      </g>
    );
  };

  const renderLink = (p: SankeyLinkProps) => {
    const l = use.links[p.index]!;
    const d = `M${p.sourceX},${p.sourceY} C${p.sourceControlX},${p.sourceY} ${p.targetControlX},${p.targetY} ${p.targetX},${p.targetY}`;
    return (
      <g
        key={`${l.source}-${l.target}`}
        onPointerEnter={() => setLinkAt(p.index)}
        onPointerLeave={() => setLinkAt(null)}
      >
        <path
          d={d}
          fill="none"
          stroke={colorOf(l.owner)}
          strokeWidth={Math.max(p.linkWidth, 1.5)}
          strokeOpacity={lit(l, p.index) ? 0.5 : 0.12}
          className="transition-[stroke-opacity] duration-150 motion-reduce:transition-none"
        />
        <path
          d={d}
          fill="none"
          stroke="transparent"
          strokeWidth={Math.max(p.linkWidth, 14)}
        />
      </g>
    );
  };

  return (
    <>
      <div className="overflow-x-auto">
        <div
          role="img"
          aria-label="Flow of classes into rooms. Choose Table for the same numbers as text."
          className="min-w-[500px]"
        >
          <ChartContainer height={Math.max(300, use.nodes.length * 32)}>
            <Sankey
              data={data}
              nodeWidth={10}
              nodePadding={22}
              iterations={0}
              sort={false}
              margin={{ top: 12, right: 168, bottom: 12, left: 138 }}
              node={renderNode}
              link={renderLink}
            />
          </ChartContainer>
        </div>
      </div>
      <p data-testid="room-flow-readout" className={READOUT}>
        {link ? (
          <>
            <strong className={VALUE}>{classes(link.value)}</strong>
            {` from ${use.nodes[link.source]!.name} in ${use.nodes[link.target]!.name} (${Math.round(
              (link.value / use.nodes[link.source]!.classes) * 100,
            )}% of them)`}
          </>
        ) : node ? (
          <>
            <strong className={VALUE}>{classes(node.classes)}</strong>
            {node.side === "class" ? ` a week: ${node.name}` : ` a week held in ${node.name}`}
          </>
        ) : (
          "Point at a band or a name to see its exact number."
        )}
      </p>
    </>
  );
}

function FlowTable({ use }: { use: RoomUse }) {
  const sources = use.nodes.filter((n) => n.side === "class");
  const targets = use.nodes.filter((n) => n.side === "room");
  const value = (s: number, t: number) =>
    use.links.find((l) => l.source === s && l.target === sources.length + t)?.value ?? 0;
  const cell = "font-mono-tabular py-1.5 pl-3 text-right";
  return (
    <div className="overflow-x-auto">
      <table
        data-testid="room-flow-table"
        className="w-full min-w-[480px] border-collapse text-[12.5px]"
      >
        <thead className="text-[11.5px] text-[var(--ink-muted)]">
          <tr>
            <th scope="col" className="py-1.5 text-left font-medium">Room</th>
            {sources.map((s) => (
              <th key={s.name} scope="col" className="py-1.5 pl-3 text-right font-medium">
                {s.name}
              </th>
            ))}
            <th scope="col" className="py-1.5 pl-3 text-right font-medium">Total</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-[var(--border-subtle)]">
          {targets.map((t, ti) => (
            <tr key={t.name}>
              <th scope="row" className="py-1.5 text-left font-medium text-[var(--ink-primary)]">
                {t.name}
              </th>
              {sources.map((s, si) => (
                <td key={s.name} className={`${cell} text-[var(--ink-secondary)]`}>
                  {value(si, ti)}
                </td>
              ))}
              <td className={`${cell} font-semibold text-[var(--ink-primary)]`}>{t.classes}</td>
            </tr>
          ))}
        </tbody>
        <tfoot className="border-t border-[var(--border-strong)] font-semibold text-[var(--ink-primary)]">
          <tr>
            <th scope="row" className="py-1.5 text-left">Total</th>
            {sources.map((s) => (
              <td key={s.name} className={cell}>{s.classes}</td>
            ))}
            <td className={cell}>{use.totalClasses}</td>
          </tr>
        </tfoot>
      </table>
    </div>
  );
}

/** One hue, light to dark, kept below half strength so the numbers stay readable. */
const heat = (used: number, open: number) =>
  open === 0
    ? "transparent"
    : `color-mix(in oklab, var(--chart-1) ${Math.round((used / open) * 48)}%, var(--bg-elevated))`;

function BusyTable({
  rows,
  days,
  perRoom,
}: {
  rows: readonly RoomUseRow[];
  days: readonly string[];
  perRoom: boolean;
}) {
  const [at, setAt] = useState<{ row: RoomUseRow; cell: number } | null>(null);
  const cell = at?.row.cells[at.cell];
  const groups = new Map<string, RoomUseRow[]>();
  for (const r of rows) groups.set(r.group, [...(groups.get(r.group) ?? []), r]);

  return (
    <>
      <div className="max-h-[560px] overflow-auto">
        <table
          data-testid="room-busy-table"
          className="w-full min-w-[480px] table-fixed border-separate border-spacing-[2px] text-[12px]"
        >
          <thead className="sticky top-0 z-10 bg-[var(--bg-elevated)] text-[11.5px] text-[var(--ink-muted)]">
            <tr>
              <th scope="col" className="w-[112px] px-1 py-1.5 text-left font-medium">
                {perRoom ? "Room" : "Time"}
              </th>
              {days.map((d) => (
                <th key={d} scope="col" className="px-1 py-1.5 text-center font-medium">
                  {d.slice(0, 3)}
                </th>
              ))}
              <th scope="col" className="w-[64px] px-1 py-1.5 text-right font-medium">Week</th>
            </tr>
          </thead>
          {[...groups].map(([group, inGroup]) => (
            <tbody key={group}>
              {group && (
                <tr>
                  <th
                    scope="rowgroup"
                    colSpan={days.length + 2}
                    className="px-1 pt-2.5 pb-0.5 text-left text-[11.5px] font-medium text-[var(--ink-muted)]"
                  >
                    {group}
                  </th>
                </tr>
              )}
              {inGroup.map((row) => (
                <tr key={row.key}>
                  <th
                    scope="row"
                    className="font-mono-tabular px-1 text-left font-medium whitespace-nowrap text-[var(--ink-primary)]"
                  >
                    {row.label}
                  </th>
                  {row.cells.map((c, i) => (
                    <td
                      key={c.day}
                      onPointerEnter={() => setAt({ row, cell: i })}
                      onPointerLeave={() => setAt(null)}
                      className="font-mono-tabular h-7 rounded-[4px] text-center text-[var(--ink-primary)] -outline-offset-1 hover:outline-2 hover:outline-[var(--ink-primary)]"
                      style={{ background: heat(c.used, c.open) }}
                    >
                      {c.open === 0 ? (
                        <span className="text-[11px] text-[var(--ink-muted)]">closed</span>
                      ) : (
                        `${c.used}/${c.open}`
                      )}
                    </td>
                  ))}
                  <td className="font-mono-tabular px-1 text-right whitespace-nowrap text-[var(--ink-secondary)]">
                    {`${row.used}/${row.open}`}
                  </td>
                </tr>
              ))}
            </tbody>
          ))}
        </table>
      </div>
      <p data-testid="room-busy-readout" className={READOUT}>
        {at && cell ? (
          cell.open === 0 ? (
            `${perRoom ? at.row.label : "Every room"} is closed on ${cell.day}${perRoom ? "" : ` at ${at.row.label}`}.`
          ) : (
            <>
              <strong className={VALUE}>{`${cell.used} of ${cell.open}`}</strong>
              {perRoom
                ? ` slots used in ${at.row.label} on ${cell.day}. ${
                    cell.free.length > 0 ? `Free: slot ${cell.free.join(", ")}.` : "Nothing free."
                  }`
                : ` rooms used on ${cell.day} at ${at.row.label}.`}
            </>
          )
        ) : perRoom ? (
          "Slots used out of slots open. Stronger colour is busier."
        ) : (
          "Rooms used out of rooms open at that time. Stronger colour is busier."
        )}
      </p>
    </>
  );
}

/** Who uses whose rooms, and when each room is busy, in the active routine. */
export function RoomUseCard({ use }: { use: RoomUse | null }) {
  const [view, setView] = useState<"chart" | "table">("chart");
  const [by, setBy] = useState<"room" | "slot">("room");
  if (!use || use.totalClasses === 0) return null;
  const owners = OWNERS.filter((o) => use.links.some((l) => l.owner === o.id));
  const facts: ReadonlyArray<[number, string]> = [
    [use.theoryInLabs, "theory classes in computer labs"],
    [use.borrowedFromTri, "bi-semester classes in tri-semester rooms"],
    [use.triOutsideOwnRooms, "tri-semester classes outside their own rooms"],
  ];

  return (
    <div className="grid grid-cols-1 items-start gap-5 min-[1280px]:grid-cols-2">
      <section
        aria-labelledby="room-flow-heading"
        data-testid="room-flow-card"
        className="ledger-card min-w-0 space-y-3 p-5"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-0.5">
            <h2
              id="room-flow-heading"
              className="text-[16px] font-semibold text-[var(--ink-primary)]"
            >
              Who Uses Which Rooms
            </h2>
            <p className="text-[12.5px] text-[var(--ink-secondary)]">
              {`${classes(use.totalClasses)} a week of CSE batches in the active routine`}
            </p>
          </div>
          <ChoiceGroup
            ariaLabel="Show room use as"
            value={view}
            onChange={setView}
            choices={[
              { value: "chart", label: "Chart" },
              { value: "table", label: "Table" },
            ]}
          />
        </div>
        <ul className="space-y-0.5 text-[12.5px] text-[var(--ink-secondary)]">
          {facts.map(([n, text]) => (
            <li key={text}>
              <span className={VALUE}>{n}</span> {text}
            </li>
          ))}
        </ul>
        {view === "table" ? (
          <FlowTable use={use} />
        ) : (
          <>
            <ul className="flex flex-wrap gap-x-4 gap-y-1 text-[12px] text-[var(--ink-secondary)]">
              {owners.map((o) => (
                <li key={o.id} className="inline-flex items-center gap-1.5">
                  <span
                    aria-hidden="true"
                    className="h-2.5 w-2.5 rounded-[2px]"
                    style={{ background: o.color }}
                  />
                  {o.label}
                </li>
              ))}
            </ul>
            <FlowChart use={use} />
          </>
        )}
        {use.otherDepartmentClasses + use.specialClasses > 0 && (
          <p className="text-[11.5px] text-[var(--ink-muted)]">
            {`Not included: ${[
              use.otherDepartmentClasses > 0 &&
                `${classes(use.otherDepartmentClasses)} a week for other departments`,
              use.specialClasses > 0 && `${use.specialClasses} Special`,
            ]
              .filter(Boolean)
              .join(", ")}.`}
          </p>
        )}
      </section>

      <section
        aria-labelledby="room-busy-heading"
        data-testid="room-busy-card"
        className="ledger-card min-w-0 space-y-3 p-5"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <h2
            id="room-busy-heading"
            className="text-[16px] font-semibold text-[var(--ink-primary)]"
          >
            When Rooms Are Busy
          </h2>
          <ChoiceGroup
            ariaLabel="Show busy rooms by"
            value={by}
            onChange={setBy}
            choices={[
              { value: "room", label: "By Room" },
              { value: "slot", label: "By Time" },
            ]}
          />
        </div>
        <BusyTable
          key={by}
          rows={by === "room" ? use.byRoom : use.bySlot}
          days={use.days}
          perRoom={by === "room"}
        />
      </section>
    </div>
  );
}
