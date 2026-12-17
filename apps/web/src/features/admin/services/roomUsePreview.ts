import { deriveRoomUse, type RoomUse } from "@/features/admin/services/roomUse";
import { getDefaultSettings } from "@/features/admin/services/settingsService";

/** Illustrative rows for the preview workspace; they add up to its daily counts. */
export function previewRoomUse(
  daily: ReadonlyArray<{ day: string; slots: number }>,
): RoomUse {
  const settings = getDefaultSettings();
  const room = (name: string, role: string, calendar = "all") => ({
    name,
    is_lab: role !== "general",
    is_active: true,
    room_pool_role: role,
    calendar_pool: calendar,
    available_slots:
      role === "ecl_lab" ? settings.working_days.map((day) => ({ day })) : [],
  });
  const rooms = [
    ...[302, 303, 304, 305, 306, 401, 402, 403, 404, 405, 406].map((n) =>
      room(`RAB-${n}`, "general"),
    ),
    ...[201, 202].map((n) => room(`RKB-${n}`, "general", "tri_semester")),
    ...[1, 2, 3, 4, 5].map((n) => room(`ACL-${n}`, "cse_lab")),
    ...[6, 7, 8].map((n) => room(`ACL-${n}`, "cse_lab", "tri_semester")),
    room("ECL-1", "ecl_lab"),
  ];
  const regular = settings.periods.filter(
    (p) => !settings.online_periods.includes(p.idx),
  );

  const routines = daily.flatMap(({ day, slots }, dayNo) =>
    regular
      .filter((p) => !(settings.blocked_periods[day] ?? []).includes(p.idx))
      .flatMap((p, i) =>
        rooms.map((r, n) => ({ p, r, order: (i * 7 + n * 5 + dayNo * 3) % 31 })),
      )
      .sort((a, b) => a.order - b.order)
      .slice(0, slots)
      .map(({ p, r, order }) => ({
        is_active: true,
        day,
        time_start: p.start,
        room: r.name,
        batch:
          r.calendar_pool === "tri_semester" && order % 6 !== 0
            ? "61"
            : String(56 + (order % 5)),
        subject_code: r.is_lab && order % 5 !== 0 ? "LAB" : "THEORY",
      })),
  );

  return deriveRoomUse({
    routines,
    rooms,
    settings,
    sections: [{ batch: "61", calendar_system: "trimester" }],
    courses: [
      { code: "LAB", class_type: "lab" },
      { code: "THEORY", class_type: "theory" },
    ],
  });
}
