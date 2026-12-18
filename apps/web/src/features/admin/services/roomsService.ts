import type { SlotMatrixEntry } from "@/features/admin/components/DaySlotMatrixPicker";
import { ACADEMIC_WEEK_DAYS } from "@/features/admin/services/facultyService";
import {
  cleanNameList,
  isRoomRulesSchemaLive,
  withRoomRuleColumns,
} from "@/services/committeeRulesSchema";
import { isSupabaseConfigured, supabase } from "@/services/supabase";

/**
 * Strictly pinned to the 8 verified baseline PostgreSQL columns on `public.timetable_rooms`
 * (`20261021214512_reconstructed_baseline.sql`). Zero probes for `campus`/`features`.
 */
export const ROOM_SELECT_COLUMNS =
  "id, name, building, is_lab, is_gallery, capacity, is_active, dept";

export const ROOM_EXTENDED_SELECT_COLUMNS =
  `${ROOM_SELECT_COLUMNS}, room_pool_role, available_slots`;

export const ROOM_FULL_SELECT_COLUMNS =
  `${ROOM_EXTENDED_SELECT_COLUMNS}, booked_slots, unavailable_days, calendar_pool`;

export type RoomCalendarPool = "all" | "bi_semester" | "tri_semester";

export const ROOM_CALENDAR_POOL_LABELS: Record<RoomCalendarPool, string> = {
  all: "All Semesters",
  bi_semester: "Bi-Semester Pool",
  tri_semester: "Tri-Semester Pool",
};

export type RoomPoolRole =
  | "general"
  | "cse_lab"
  | "ecl_lab"
  | "physics_lab"
  | "gallery"
  | "other";

export const ROOM_POOL_ROLE_LABELS: Record<RoomPoolRole, string> = {
  general: "General Classroom",
  cse_lab: "CSE Lab",
  ecl_lab: "ECL Lab (EEE-Shared)",
  physics_lab: "Physics Lab",
  gallery: "Gallery Hall",
  other: "Other Departments",
};

export interface TimetableRoomRecord {
  id: string;
  name: string;
  building: string | null;
  is_lab: boolean;
  is_gallery: boolean;
  capacity: number | null;
  is_active: boolean;
  dept: string | null;
  room_pool_role?: RoomPoolRole;
  available_slots?: SlotMatrixEntry[];
  booked_slots?: SlotMatrixEntry[];
  unavailable_days?: string[];
  calendar_pool?: RoomCalendarPool;
  /** Batches that may not use this room, for theory and for labs (RM-10). */
  excluded_batches_theory?: string[];
  excluded_batches_lab?: string[];
}

export interface RoomWriteInput {
  name: string;
  building?: string | null;
  is_lab: boolean;
  is_gallery: boolean;
  capacity?: number | null;
  is_active: boolean;
  dept?: string | null;
  room_pool_role?: RoomPoolRole;
  available_slots?: SlotMatrixEntry[];
  booked_slots?: SlotMatrixEntry[];
  unavailable_days?: string[];
  calendar_pool?: RoomCalendarPool;
  /** Batches that may not use this room, for theory and for labs (RM-10). */
  excluded_batches_theory?: string[];
  excluded_batches_lab?: string[];
}

export interface RoomWritePayload {
  name: string;
  building: string | null;
  is_lab: boolean;
  is_gallery: boolean;
  capacity: number | null;
  is_active: boolean;
  dept: string | null;
}

export interface ExtendedRoomWritePayload extends RoomWritePayload {
  room_pool_role: RoomPoolRole;
  available_slots: SlotMatrixEntry[];
}

export interface FullRoomWritePayload extends ExtendedRoomWritePayload {
  booked_slots: SlotMatrixEntry[];
  unavailable_days: string[];
  calendar_pool: RoomCalendarPool;
  /** Batches that may not use this room, for theory and for labs (RM-10). */
  excluded_batches_theory?: string[];
  excluded_batches_lab?: string[];
}

function normalizeSlotList(raw: unknown): SlotMatrixEntry[] {
  if (!Array.isArray(raw)) return [];
  const validDays = new Set<string>(ACADEMIC_WEEK_DAYS);
  const seen = new Set<string>();
  const out: SlotMatrixEntry[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const obj = item as {
      day?: unknown;
      period_idx?: unknown;
      start?: unknown;
      end?: unknown;
    };
    const day = String(obj.day ?? "").trim();
    if (!validDays.has(day)) continue;
    const hasPeriod =
      obj.period_idx !== undefined &&
      obj.period_idx !== null &&
      obj.period_idx !== "";
    const periodIdx = hasPeriod ? Number(obj.period_idx) : Number.NaN;
    const start =
      typeof obj.start === "string" && obj.start.trim()
        ? obj.start.trim()
        : undefined;
    const end =
      typeof obj.end === "string" && obj.end.trim()
        ? obj.end.trim()
        : undefined;

    if (Number.isInteger(periodIdx) && periodIdx >= 1 && periodIdx <= 12) {
      const key = `${day}|p:${periodIdx}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ day, period_idx: periodIdx });
    } else if (start && end) {
      const key = `${day}|t:${start}-${end}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ day, start, end });
    }
  }
  return out;
}

function normalizeUnavailableDays(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const validDays = new Set<string>(ACADEMIC_WEEK_DAYS);
  const inputSet = new Set(raw.map((d) => String(d).trim()));
  return ACADEMIC_WEEK_DAYS.filter((d) => validDays.has(d) && inputSet.has(d));
}

function normalizeCalendarPool(raw: unknown): RoomCalendarPool {
  const val = String(raw ?? "all").trim().toLowerCase();
  if (val === "bi_semester" || val === "tri_semester") return val;
  return "all";
}

export function inferRoomPoolRole(input: {
  name: string;
  is_lab: boolean;
  is_gallery: boolean;
  room_pool_role?: RoomPoolRole;
}): RoomPoolRole {
  if (input.room_pool_role) return input.room_pool_role;
  if (input.is_gallery) return "gallery";
  if (/^ECL([-_ \d]|$)/i.test(input.name.trim())) return "ecl_lab";
  if (input.is_lab && /(^|[^a-z])phy(sics)?([-_ \d]|$)/i.test(input.name.trim())) {
    return "physics_lab";
  }
  if (input.is_lab) return "cse_lab";
  return "general";
}

/**
 * Emits ONLY the 7 writable baseline columns on `public.timetable_rooms`.
 * Never includes Stage 5A extended columns when targeting pre-migration DBs.
 */
export function toRoomWritePayload(input: RoomWriteInput): RoomWritePayload {
  const normalizedName = input.name.trim().toUpperCase();
  const building = input.building?.trim() ? input.building.trim() : null;
  const dept = input.dept?.trim() ? input.dept.trim() : null;
  const capacity =
    typeof input.capacity === "number" && Number.isFinite(input.capacity)
      ? Math.trunc(input.capacity)
      : null;

  return {
    name: normalizedName,
    building,
    is_lab: Boolean(input.is_lab),
    is_gallery: Boolean(input.is_gallery),
    capacity,
    is_active: Boolean(input.is_active),
    dept,
  };
}

export function toExtendedRoomWritePayload(
  input: RoomWriteInput,
): ExtendedRoomWritePayload {
  const base = toRoomWritePayload(input);
  const role = inferRoomPoolRole({
    name: base.name,
    is_lab: base.is_lab,
    is_gallery: base.is_gallery,
    room_pool_role: input.room_pool_role,
  });
  // Another department's room can be a lab or a classroom, so its own switch decides.
  const isLabRole =
    role === "cse_lab" ||
    role === "ecl_lab" ||
    role === "physics_lab" ||
    (role === "other" && base.is_lab);
  const isGalleryRole = role === "gallery";
  return {
    ...base,
    is_lab: isLabRole,
    is_gallery: isGalleryRole,
    room_pool_role: role,
    // Preserve optional or required availability slot windows across ALL 5 room types
    available_slots: normalizeSlotList(input.available_slots),
  };
}

export function toFullRoomWritePayload(
  input: RoomWriteInput,
  withRoomRules = false,
): FullRoomWritePayload {
  const ext = toExtendedRoomWritePayload(input);
  return {
    ...ext,
    booked_slots: normalizeSlotList(input.booked_slots),
    unavailable_days: normalizeUnavailableDays(input.unavailable_days),
    calendar_pool: normalizeCalendarPool(input.calendar_pool),
    // A caller that does not know these fields must not clear them.
    ...(withRoomRules && input.excluded_batches_theory !== undefined
      ? { excluded_batches_theory: cleanNameList(input.excluded_batches_theory) }
      : {}),
    ...(withRoomRules && input.excluded_batches_lab !== undefined
      ? { excluded_batches_lab: cleanNameList(input.excluded_batches_lab) }
      : {}),
  };
}

const fullColumns = (roomRulesLive: boolean) =>
  withRoomRuleColumns(ROOM_FULL_SELECT_COLUMNS, "timetable_rooms", roomRulesLive);

function isMissingColumnError(err: { code?: string; message?: string } | null): boolean {
  if (!err) return false;
  const code = err.code ?? "";
  const msg = (err.message ?? "").toLowerCase();
  return code === "42703" || code === "PGRST204" || msg.includes("column");
}

function normalizeRoomRow(
  raw: Record<string, unknown>,
  extended: boolean,
  committeeExt = false,
): TimetableRoomRecord {
  const base: TimetableRoomRecord = {
    id: String(raw.id),
    name: String(raw.name ?? "").trim().toUpperCase(),
    building: raw.building ? String(raw.building) : null,
    is_lab: Boolean(raw.is_lab),
    is_gallery: Boolean(raw.is_gallery),
    capacity: typeof raw.capacity === "number" ? raw.capacity : null,
    is_active: raw.is_active !== false,
    dept: raw.dept ? String(raw.dept) : null,
  };
  if (!extended) return base;

  const rawRole = String(raw.room_pool_role ?? "general").toLowerCase();
  const validRoles = new Set<RoomPoolRole>([
    "general",
    "cse_lab",
    "ecl_lab",
    "physics_lab",
    "gallery",
    "other",
  ]);
  const room_pool_role = validRoles.has(rawRole as RoomPoolRole)
    ? (rawRole as RoomPoolRole)
    : inferRoomPoolRole(base);

  return {
    ...base,
    room_pool_role,
    available_slots: normalizeSlotList(raw.available_slots),
    booked_slots: committeeExt ? normalizeSlotList(raw.booked_slots) : [],
    unavailable_days: committeeExt
      ? normalizeUnavailableDays(raw.unavailable_days)
      : [],
    calendar_pool: committeeExt
      ? normalizeCalendarPool(raw.calendar_pool)
      : "all",
    excluded_batches_theory: cleanNameList(raw.excluded_batches_theory),
    excluded_batches_lab: cleanNameList(raw.excluded_batches_lab),
  };
}

let cachedRoomExtendedSupported: boolean | null = null;
let cachedRoomCommitteeExtSupported: boolean | null = null;

export async function isRoomExtendedSchemaLive(
  isDevPreview: boolean,
): Promise<boolean> {
  if (isDevPreview || !isSupabaseConfigured || !supabase) return true;
  if (cachedRoomExtendedSupported !== null) return cachedRoomExtendedSupported;
  const { error } = await supabase
    .from("timetable_rooms")
    .select("id, room_pool_role, available_slots")
    .limit(1);
  cachedRoomExtendedSupported = !error || !isMissingColumnError(error);
  return cachedRoomExtendedSupported;
}

const devPreviewRoomsStore: TimetableRoomRecord[] = [];

export async function fetchRooms(
  isDevPreview: boolean,
): Promise<TimetableRoomRecord[]> {
  if (isDevPreview || !isSupabaseConfigured || !supabase) {
    return [...devPreviewRoomsStore].sort((a, b) => a.name.localeCompare(b.name));
  }

  if (cachedRoomCommitteeExtSupported !== false) {
    const fullRes = await supabase
      .from("timetable_rooms")
      .select(fullColumns(await isRoomRulesSchemaLive()))
      .order("is_lab", { ascending: false })
      .order("name");

    if (!fullRes.error) {
      cachedRoomExtendedSupported = true;
      cachedRoomCommitteeExtSupported = true;
      return ((fullRes.data ?? []) as unknown as Record<string, unknown>[]).map(
        (r) => normalizeRoomRow(r, true, true),
      );
    }
    if (!isMissingColumnError(fullRes.error)) {
      throw new Error(fullRes.error.message);
    }
    cachedRoomCommitteeExtSupported = false;
  }

  const extRes = await supabase
    .from("timetable_rooms")
    .select(ROOM_EXTENDED_SELECT_COLUMNS)
    .order("is_lab", { ascending: false })
    .order("name");

  if (!extRes.error) {
    cachedRoomExtendedSupported = true;
    return ((extRes.data ?? []) as unknown as Record<string, unknown>[]).map((r) =>
      normalizeRoomRow(r, true, false),
    );
  }

  if (!isMissingColumnError(extRes.error)) {
    throw new Error(extRes.error.message);
  }

  cachedRoomExtendedSupported = false;
  const { data, error } = await supabase
    .from("timetable_rooms")
    .select(ROOM_SELECT_COLUMNS)
    .order("is_lab", { ascending: false })
    .order("name");

  if (error) {
    throw new Error(error.message);
  }

  return ((data ?? []) as unknown as Record<string, unknown>[]).map((r) =>
    normalizeRoomRow(r, false, false),
  );
}

export async function createRoom(
  input: RoomWriteInput,
  isDevPreview: boolean,
): Promise<TimetableRoomRecord> {
  if (isDevPreview || !isSupabaseConfigured || !supabase) {
    const fullPayload = toFullRoomWritePayload(input, true);
    const duplicate = devPreviewRoomsStore.some((r) => r.name === fullPayload.name);
    if (duplicate) {
      throw new Error(`Room "${fullPayload.name}" already exists.`);
    }
    const created: TimetableRoomRecord = {
      id: `preview-room-${Date.now()}`,
      ...fullPayload,
    };
    devPreviewRoomsStore.push(created);
    return created;
  }

  if (cachedRoomCommitteeExtSupported !== false) {
    const roomRulesLive = await isRoomRulesSchemaLive();
    const fullPayload = toFullRoomWritePayload(input, roomRulesLive);
    const { data, error } = await supabase
      .from("timetable_rooms")
      .insert(fullPayload)
      .select(fullColumns(roomRulesLive))
      .single();

    if (!error) {
      cachedRoomExtendedSupported = true;
      cachedRoomCommitteeExtSupported = true;
      return normalizeRoomRow(data as unknown as Record<string, unknown>, true, true);
    }
    if (!isMissingColumnError(error)) {
      throw new Error(error.message);
    }
    cachedRoomCommitteeExtSupported = false;
  }

  if (cachedRoomExtendedSupported !== false) {
    const extPayload = toExtendedRoomWritePayload(input);
    const { data, error } = await supabase
      .from("timetable_rooms")
      .insert(extPayload)
      .select(ROOM_EXTENDED_SELECT_COLUMNS)
      .single();

    if (!error) {
      cachedRoomExtendedSupported = true;
      return normalizeRoomRow(data as unknown as Record<string, unknown>, true, false);
    }
    if (!isMissingColumnError(error)) {
      throw new Error(error.message);
    }
    cachedRoomExtendedSupported = false;
  }

  const payload = toRoomWritePayload(input);
  const { data, error } = await supabase
    .from("timetable_rooms")
    .insert(payload)
    .select(ROOM_SELECT_COLUMNS)
    .single();

  if (error) {
    throw new Error(error.message);
  }

  return normalizeRoomRow(data as unknown as Record<string, unknown>, false, false);
}

export async function updateRoom(
  id: string,
  input: RoomWriteInput,
  isDevPreview: boolean,
): Promise<TimetableRoomRecord> {
  if (isDevPreview || !isSupabaseConfigured || !supabase) {
    const fullPayload = toFullRoomWritePayload(input, true);
    const idx = devPreviewRoomsStore.findIndex((r) => r.id === id);
    if (idx === -1) throw new Error("Room record not found.");
    const updated: TimetableRoomRecord = { ...devPreviewRoomsStore[idx]!, ...fullPayload };
    devPreviewRoomsStore[idx] = updated;
    return updated;
  }

  if (cachedRoomCommitteeExtSupported !== false) {
    const roomRulesLive = await isRoomRulesSchemaLive();
    const fullPayload = toFullRoomWritePayload(input, roomRulesLive);
    const { data, error } = await supabase
      .from("timetable_rooms")
      .update(fullPayload)
      .eq("id", id)
      .select(fullColumns(roomRulesLive))
      .single();

    if (!error) {
      cachedRoomExtendedSupported = true;
      cachedRoomCommitteeExtSupported = true;
      return normalizeRoomRow(data as unknown as Record<string, unknown>, true, true);
    }
    if (!isMissingColumnError(error)) {
      throw new Error(error.message);
    }
    cachedRoomCommitteeExtSupported = false;
  }

  if (cachedRoomExtendedSupported !== false) {
    const extPayload = toExtendedRoomWritePayload(input);
    const { data, error } = await supabase
      .from("timetable_rooms")
      .update(extPayload)
      .eq("id", id)
      .select(ROOM_EXTENDED_SELECT_COLUMNS)
      .single();

    if (!error) {
      cachedRoomExtendedSupported = true;
      return normalizeRoomRow(data as unknown as Record<string, unknown>, true, false);
    }
    if (!isMissingColumnError(error)) {
      throw new Error(error.message);
    }
    cachedRoomExtendedSupported = false;
  }

  const payload = toRoomWritePayload(input);
  const { data, error } = await supabase
    .from("timetable_rooms")
    .update(payload)
    .eq("id", id)
    .select(ROOM_SELECT_COLUMNS)
    .single();

  if (error) {
    throw new Error(error.message);
  }

  return normalizeRoomRow(data as unknown as Record<string, unknown>, false, false);
}

export async function bulkSetRoomsActive(
  ids: readonly string[],
  isActive: boolean,
  isDevPreview: boolean,
): Promise<void> {
  if (ids.length === 0) return;

  if (isDevPreview || !isSupabaseConfigured || !supabase) {
    for (const r of devPreviewRoomsStore) {
      if (ids.includes(r.id)) r.is_active = isActive;
    }
    return;
  }

  const { error } = await supabase
    .from("timetable_rooms")
    .update({ is_active: isActive })
    .in("id", [...ids]);

  if (error) {
    throw new Error(error.message);
  }
}

export async function deleteRooms(
  ids: readonly string[],
  isDevPreview: boolean,
): Promise<void> {
  if (ids.length === 0) return;

  if (isDevPreview || !isSupabaseConfigured || !supabase) {
    for (let i = devPreviewRoomsStore.length - 1; i >= 0; i--) {
      if (ids.includes(devPreviewRoomsStore[i]!.id)) {
        devPreviewRoomsStore.splice(i, 1);
      }
    }
    return;
  }

  const { error } = await supabase
    .from("timetable_rooms")
    .delete()
    .in("id", [...ids]);

  if (error) {
    throw new Error(error.message);
  }
}
