import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { RoomUseCard } from "@/features/admin/components/RoomUseCard";
import { getDevPreviewCounts } from "@/features/admin/services/adminDashboardService";
import { roomOpenSlots } from "@/features/admin/services/dashboardMetrics";
import { deriveRoomUse } from "@/features/admin/services/roomUse";

afterEach(cleanup);

const settings = {
  working_days: ["Sunday", "Friday"],
  periods: [
    { idx: 1, start: "09:00", end: "10:15" },
    { idx: 2, start: "10:20", end: "11:35" },
    { idx: 8, start: "19:00", end: "20:20" },
  ],
  blocked_periods: { Friday: [2] },
  online_periods: [8],
  excluded_periods: [],
};
const rooms = [
  { name: "R1", room_pool_role: "general", calendar_pool: "all" },
  { name: "T1", room_pool_role: "general", calendar_pool: "tri_semester" },
  { name: "L1", room_pool_role: "cse_lab", is_lab: true, calendar_pool: "all" },
  { name: "OFF", room_pool_role: "general", is_active: false },
];
const row = (patch: object) => ({
  is_active: true,
  day: "Sunday",
  time_start: "09:00:00",
  batch: "66",
  room: "R1",
  subject_code: "CSE-1111",
  ...patch,
});
const routines = [
  row({}),
  row({ room: "T1" }), // bi-semester class in a tri-semester room
  row({ room: "L1", time_start: "10:20" }), // theory in a computer lab
  row({ room: "L1", subject_code: "CSE-1112" }),
  row({ batch: "62", room: "T1", time_start: "10:20" }),
  row({ batch: "62", day: "Friday" }), // tri-semester class outside its own rooms
  row({ room: null, time_start: "19:00" }),
  row({ room: "TBA" }),
  row({ batch: "EEE-1", is_service: true, room: "R1", day: "Friday", time_start: "09:00" }),
  row({ is_active: false }),
];
const use = deriveRoomUse({
  routines,
  rooms,
  settings,
  sections: [{ batch: "62", calendar_system: "trimester" }],
  courses: [
    { code: "CSE-1111", class_type: "theory" },
    { code: "CSE-1112", class_type: "lab" },
  ],
});
const flow = (from: string, to: string) =>
  use.links.find(
    (l) => use.nodes[l.source]!.name === from && use.nodes[l.target]!.name === to,
  )?.value ?? 0;

describe("Room use", () => {
  it("puts every active CSE class in exactly one flow, and other departments apart", () => {
    expect(use.totalClasses).toBe(8);
    expect(use.otherDepartmentClasses).toBe(1);
    expect(use.nodes.some((n) => /other/i.test(n.name))).toBe(false);
    expect(use.links.reduce((n, l) => n + l.value, 0)).toBe(8);
    for (const side of ["class", "room"] as const) {
      expect(
        use.nodes.filter((n) => n.side === side).reduce((n, x) => n + x.classes, 0),
      ).toBe(8);
    }
  });

  it("separates theory in labs and borrowed rooms", () => {
    expect(flow("Bi-sem theory", "Computer labs")).toBe(1);
    expect(flow("Bi-sem labs", "Computer labs")).toBe(1);
    expect(flow("Bi-sem theory", "Tri-sem classrooms")).toBe(1);
    expect(flow("Bi-sem theory", "Online")).toBe(1);
    expect(flow("Bi-sem theory", "No room yet")).toBe(1);
    expect([use.theoryInLabs, use.borrowedFromTri, use.triOutsideOwnRooms]).toEqual([1, 1, 1]);
  });

  it("counts used and free slots per room, without blocked or online slots", () => {
    const r1 = use.byRoom.find((r) => r.label === "R1")!;
    expect(r1.cells).toEqual([
      { day: "Sunday", used: 1, open: 2, free: [2] },
      { day: "Friday", used: 1, open: 1, free: [] },
    ]);
    expect(use.byRoom.map((r) => r.label)).toEqual(["R1", "T1", "L1"]);
    expect(use.bySlot.map((s) => [s.label, s.used, s.open])).toEqual([
      ["09:00–10:15", 4, 6],
      ["10:20–11:35", 2, 3],
    ]);
  });

  it("leaves out a room's booked slots and closed days", () => {
    const slots = roomOpenSlots(
      { name: "X", booked_slots: [{ day: "Sunday", period_idx: 1 }], unavailable_days: ["Friday"] },
      ["Sunday", "Friday"],
      [1, 2],
      {},
    );
    expect(slots).toEqual([{ day: "Sunday", idx: 2 }]);
  });

  it("shows the same numbers in the table and names the free slots on hover", () => {
    render(<RoomUseCard use={use} />);
    fireEvent.click(screen.getByRole("button", { name: "Table" }));
    const table = screen.getByTestId("room-flow-table");
    const cells = within(table).getAllByRole("cell").map((c) => Number(c.textContent));
    expect(cells.at(-1)).toBe(8);
    expect(screen.getByTestId("room-flow-card").textContent).toContain(
      "Not included: 1 class a week for other departments.",
    );
    const busy = within(screen.getByTestId("room-busy-table"));
    fireEvent.pointerEnter(busy.getAllByText("1/2")[0]!);
    expect(screen.getByTestId("room-busy-readout").textContent).toBe(
      "1 of 2 slots used in R1 on Sunday. Free: slot 2.",
    );
    fireEvent.click(screen.getByRole("button", { name: "By Time" }));
    expect(screen.getByText("09:00–10:15")).toBeTruthy();
  });

  it("shows nothing without a routine, and a preview that matches its own counts", () => {
    const { container } = render(<RoomUseCard use={null} />);
    expect(container.textContent).toBe("");
    const preview = getDevPreviewCounts();
    expect(preview.roomUse!.totalClasses).toBe(preview.activeRoutineEntries);
  });
});
