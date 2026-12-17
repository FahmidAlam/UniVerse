import {
  isOurRoom,
  isOutsideOurRooms,
  isSpecial,
  normalizeNonTbaRoom,
  roomOpenSlots,
  type HealthRoomMeta,
  type HealthRoutineRowLike,
  type HealthSettingsMeta,
} from "@/features/admin/services/dashboardMetrics";
import { isLabCourseCode } from "@/features/routine/services/distributionXlsxBuilder";

/** Which CSE batches a class is for. Colour follows this, never the rank of a flow. */
export type ClassOwner = "bi" | "tri";

export interface RoomFlowNode {
  name: string;
  side: "class" | "room";
  owner: ClassOwner | null;
  classes: number;
}

export interface RoomFlowLink {
  source: number;
  target: number;
  value: number;
  owner: ClassOwner;
}

export interface RoomUseCell {
  day: string;
  used: number;
  open: number;
  /** Open slots with no class, as slot numbers. */
  free: number[];
}

export interface RoomUseRow {
  key: string;
  label: string;
  group: string;
  used: number;
  open: number;
  cells: RoomUseCell[];
}

export interface RoomUse {
  /** Classes of CSE batches. Each one lands in exactly one flow. */
  totalClasses: number;
  /** Classes for other departments, kept out of the flows. */
  otherDepartmentClasses: number;
  /** Special classes placed by hand, kept out of the flows. Their rooms count as busy. */
  specialClasses: number;
  nodes: RoomFlowNode[];
  links: RoomFlowLink[];
  theoryInLabs: number;
  /** Bi-semester classes held in tri-semester rooms. */
  borrowedFromTri: number;
  /** Tri-semester classes held in bi-semester or shared rooms. */
  triOutsideOwnRooms: number;
  days: string[];
  byRoom: RoomUseRow[];
  bySlot: RoomUseRow[];
}

const OWNER_LABEL: Record<ClassOwner, string> = {
  bi: "Bi-sem",
  tri: "Tri-sem",
};

const SOURCE_ORDER = [
  "Bi-sem theory",
  "Bi-sem labs",
  "Tri-sem theory",
  "Tri-sem labs",
];
const COMPUTER_LABS = ["Computer labs", "Tri-sem computer labs"];
const SINGLE_LABS = ["ECL", "Physics lab"];
const ROOM_ORDER = [
  "Classrooms",
  "Tri-sem classrooms",
  ...COMPUTER_LABS,
  ...SINGLE_LABS,
  "Rooms not on the list",
  "Online",
  "No room yet",
];

const key = (v: unknown) => String(v ?? "").trim().toUpperCase();

const hhmm = (raw: unknown) => {
  const m = /^(\d{1,2}):(\d{2})/.exec(typeof raw === "string" ? raw.trim() : "");
  return m ? `${m[1]!.padStart(2, "0")}:${m[2]}` : "";
};

function roomGroup(room: HealthRoomMeta): string {
  if (room.room_pool_role === "ecl_lab") return "ECL";
  if (room.room_pool_role === "physics_lab") return "Physics lab";
  const tri = room.calendar_pool === "tri_semester";
  if (room.room_pool_role === "cse_lab" || room.is_lab) {
    return tri ? "Tri-sem computer labs" : "Computer labs";
  }
  return tri ? "Tri-sem classrooms" : "Classrooms";
}

/**
 * Who uses whose rooms, and when each room is busy, from the active routine.
 * A count of classes and slots: it never says how full a room is with students.
 */
export function deriveRoomUse({
  routines,
  rooms: allRooms,
  settings,
  sections,
  courses,
}: {
  routines: ReadonlyArray<HealthRoutineRowLike>;
  rooms: ReadonlyArray<HealthRoomMeta>;
  settings: HealthSettingsMeta;
  sections: ReadonlyArray<{ batch: string; calendar_system: string }>;
  courses: ReadonlyArray<{ code: string; class_type?: string | null }>;
}): RoomUse {
  const rooms = allRooms.filter(isOurRoom);
  const triBatches = new Set(
    sections.filter((s) => s.calendar_system === "trimester").map((s) => key(s.batch)),
  );
  const classType = new Map(courses.map((c) => [key(c.code), c.class_type]));
  const roomByName = new Map(rooms.map((r) => [key(r.name), r]));
  const online = new Set(settings.online_periods ?? []);
  const excluded = new Set(settings.excluded_periods ?? []);
  const periods = [...(settings.periods ?? [])].sort((a, b) => a.idx - b.idx);
  const periodAt = new Map(periods.map((p) => [hhmm(p.start), p.idx]));
  const days = [...(settings.working_days ?? [])];

  const flows = new Map<string, { source: string; target: string; owner: ClassOwner; value: number }>();
  const busy = new Map<string, Set<string>>();
  const use = {
    totalClasses: 0,
    otherDepartmentClasses: 0,
    specialClasses: 0,
    theoryInLabs: 0,
    borrowedFromTri: 0,
    triOutsideOwnRooms: 0,
  };

  for (const row of routines) {
    if (row.is_active === false) continue;
    const idx = periodAt.get(hhmm(row.time_start));
    const name = normalizeNonTbaRoom(row.room);
    const room = isOutsideOurRooms(row) ? undefined : roomByName.get(key(name));
    const isOnline =
      /^online$/i.test(name ?? "") || (idx !== undefined && online.has(idx));
    if (room && !isOnline && idx !== undefined && typeof row.day === "string") {
      // A room is busy whoever uses it, so this counts every department.
      const slots = busy.get(key(name)) ?? new Set<string>();
      slots.add(`${row.day}|${idx}`);
      busy.set(key(name), slots);
    }
    if (row.is_service) {
      use.otherDepartmentClasses += 1;
      continue;
    }
    if (isSpecial(row)) {
      use.specialClasses += 1;
      continue;
    }
    use.totalClasses += 1;
    const owner: ClassOwner = triBatches.has(key(row.batch)) ? "tri" : "bi";
    const known = classType.get(key(row.subject_code));
    const isLab = known
      ? known === "lab"
      : isLabCourseCode(
          String(row.subject_code ?? ""),
          typeof row.subject === "string" ? row.subject : "",
        );
    const source = `${OWNER_LABEL[owner]} ${isLab ? "labs" : "theory"}`;
    let target: string;
    if (isOnline) {
      target = "Online";
    } else if (!name) {
      target = "No room yet";
    } else if (!room) {
      target = "Rooms not on the list";
    } else {
      target = roomGroup(room);
      if (!isLab && COMPUTER_LABS.includes(target)) {
        use.theoryInLabs += 1;
      }
      const triRoom = room.calendar_pool === "tri_semester";
      if (owner === "bi" && triRoom) use.borrowedFromTri += 1;
      if (owner === "tri" && !triRoom && !SINGLE_LABS.includes(target)) {
        use.triOutsideOwnRooms += 1;
      }
    }
    const flowKey = `${source}|${target}`;
    const flow = flows.get(flowKey) ?? { source, target, owner, value: 0 };
    flow.value += 1;
    flows.set(flowKey, flow);
  }

  // ── Who uses whose rooms ──
  const entries = [...flows.values()];
  const total = (side: "source" | "target", name: string) =>
    entries.reduce((n, e) => (e[side] === name ? n + e.value : n), 0);
  const sources = SOURCE_ORDER.filter((s) => total("source", s) > 0);
  const targets = ROOM_ORDER.filter((t) => total("target", t) > 0);
  const nodes: RoomFlowNode[] = [
    ...sources.map((name) => ({
      name,
      side: "class" as const,
      owner: entries.find((e) => e.source === name)!.owner,
      classes: total("source", name),
    })),
    ...targets.map((name) => ({
      name,
      side: "room" as const,
      owner: null,
      classes: total("target", name),
    })),
  ];
  const links: RoomFlowLink[] = entries
    .map((e) => ({
      source: sources.indexOf(e.source),
      target: sources.length + targets.indexOf(e.target),
      value: e.value,
      owner: e.owner,
    }))
    .sort((a, b) => a.source - b.source || a.target - b.target);

  // ── When each room is busy ──
  const regular = periods.filter((p) => !online.has(p.idx) && !excluded.has(p.idx));
  const regularIdxs = regular.map((p) => p.idx);
  const openByRoom = new Map(
    rooms
      .filter((r) => r.is_active !== false)
      .map((r) => [
        key(r.name),
        new Set(
          roomOpenSlots(r, days, regularIdxs, settings.blocked_periods ?? {}).map(
            (s) => `${s.day}|${s.idx}`,
          ),
        ),
      ]),
  );
  const isBusy = (room: HealthRoomMeta, slot: string) =>
    Boolean(busy.get(key(room.name))?.has(slot));
  // A class in a closed slot still counts, so "used" can never exceed "open".
  const isOpen = (room: HealthRoomMeta, slot: string) =>
    Boolean(openByRoom.get(key(room.name))?.has(slot)) || isBusy(room, slot);
  const listed = rooms.filter(
    (r) => openByRoom.has(key(r.name)) || busy.has(key(r.name)),
  );
  const toRow = (
    rowKey: string,
    label: string,
    group: string,
    cells: RoomUseCell[],
  ): RoomUseRow => ({
    key: rowKey,
    label,
    group,
    cells,
    used: cells.reduce((n, c) => n + c.used, 0),
    open: cells.reduce((n, c) => n + c.open, 0),
  });

  const byRoom = listed
    .map((room) =>
      toRow(
        key(room.name),
        room.name,
        roomGroup(room),
        days.map((day) => {
          const open = regularIdxs.filter((i) => isOpen(room, `${day}|${i}`));
          const free = open.filter((i) => !isBusy(room, `${day}|${i}`));
          return { day, used: open.length - free.length, open: open.length, free };
        }),
      ),
    )
    .sort(
      (a, b) =>
        ROOM_ORDER.indexOf(a.group) - ROOM_ORDER.indexOf(b.group) ||
        a.label.localeCompare(b.label, "en", { numeric: true }),
    );

  const bySlot = regular.map((p) =>
    toRow(
      String(p.idx),
      `${hhmm(p.start)}–${hhmm(p.end)}`,
      "",
      days.map((day) => {
        const slot = `${day}|${p.idx}`;
        return {
          day,
          used: listed.filter((r) => isBusy(r, slot)).length,
          open: listed.filter((r) => isOpen(r, slot)).length,
          free: [],
        };
      }),
    ),
  );

  return { ...use, nodes, links, days, byRoom, bySlot };
}
