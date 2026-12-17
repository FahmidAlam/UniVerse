import { afterEach, describe, expect, it, vi } from "vitest";

describe("Phase 2A Supabase error transparency (zero silent failure)", () => {
  afterEach(() => {
    vi.doUnmock("@/services/supabase");
  });

  it("surfaces 400/403/409/500 errors from rooms, faculty, course assignments, and settings services", async () => {
    vi.resetModules();

    vi.doMock("@/services/supabase", () => ({
      isSupabaseConfigured: true,
      supabase: {
        from: (table: string) => {
          if (table === "timetable_rooms") {
            return {
              select: () => ({
                order: () => ({
                  order: async () => ({
                    data: null,
                    error: { status: 403, message: "RLS policy denied room select" },
                  }),
                }),
              }),
              insert: () => ({
                select: () => ({
                  single: async () => ({
                    data: null,
                    error: { status: 409, message: "duplicate room name RAB-302" },
                  }),
                }),
              }),
            };
          }
          if (table === "timetable_faculty") {
            return {
              select: () => ({
                order: async () => ({
                  data: null,
                  error: { status: 500, message: "database connection reset" },
                }),
              }),
            };
          }
          if (table === "timetable_distribution_boards") {
            return {
              select: () => ({
                order: () => ({
                  limit: () => ({
                    maybeSingle: async () => ({
                      data: null,
                      error: { status: 403, message: "RLS policy denied board select" },
                    }),
                  }),
                }),
              }),
            };
          }
          return {
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({
                  data: null,
                  error: { status: 500, message: "settings read failed" },
                }),
              }),
            }),
          };
        },
      },
    }));

    const roomsMod = await import("@/features/admin/services/roomsService");
    const facultyMod = await import("@/features/admin/services/facultyService");
    const boardMod = await import("@/features/admin/services/courseAssignmentsService");
    const settingsMod = await import("@/features/admin/services/settingsService");

    await expect(roomsMod.fetchRooms(false)).rejects.toThrow(
      /RLS policy denied room select/i,
    );
    await expect(
      roomsMod.createRoom(
        { name: "RAB-302", is_lab: false, is_gallery: false, is_active: true },
        false,
      ),
    ).rejects.toThrow(/duplicate room name RAB-302/i);

    await expect(facultyMod.fetchFaculty(false)).rejects.toThrow(
      /database connection reset/i,
    );

    // An unread list must never look like an empty one.
    await expect(boardMod.fetchDistributionBoardSnapshot(false)).rejects.toThrow(
      /RLS policy denied board select/i,
    );

    await expect(settingsMod.fetchTimetableSettings(false)).rejects.toThrow(
      /settings read failed/i,
    );
  });
});
