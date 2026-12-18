import { zodResolver } from "@hookform/resolvers/zod";
import {
  ArrowRight,
  Buildings,
  Desktop,
  Info,
  MagnifyingGlass,
  PencilSimple,
  Plus,
  Trash,
} from "@phosphor-icons/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useRef, useState } from "react";
import { Controller, useForm } from "react-hook-form";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import { z } from "zod";
import {
  LedgerEmptyState,
  LedgerErrorRecovery,
  LedgerFilterEmpty,
  LedgerTableSkeleton,
  StagedFeatureNotice,
} from "@/components/ui/AsyncStates";
import { AnimatedTabs } from "@/components/ui/AnimatedTabs";
import { Badge } from "@/components/ui/Badge";
import { RuleBadge } from "@/components/ui/RuleBadge";
import { Button } from "@/components/ui/Button";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import {
  DataLedgerTable,
  HoverCopyButton,
  type BulkActionItem,
  type DataLedgerColumn,
} from "@/components/ui/DataLedgerTable";
import { ListPicker } from "@/components/ui/ListPicker";
import { MasterDetailShell } from "@/components/ui/MasterDetailShell";
import { StickyDirtyBar } from "@/components/ui/StickyDirtyBar";
import { Switch } from "@/components/ui/Switch";
import { useOpenFromUrl } from "@/core/hooks/useOpenFromUrl";
import { useWorkspaceShortcuts } from "@/core/hooks/useWorkspaceShortcuts";
import { AdminPageHeader } from "@/features/admin/components/AdminPageHeader";
import {
  DaySlotMatrixPicker,
  type SlotMatrixEntry,
} from "@/features/admin/components/DaySlotMatrixPicker";
import {
  ACADEMIC_WEEK_DAYS,
  fetchFaculty,
  INSTITUTIONAL_DEPARTMENTS,
} from "@/features/admin/services/facultyService";
import {
  bulkSetRoomsActive,
  createRoom,
  deleteRooms,
  fetchRooms,
  inferRoomPoolRole,
  isRoomExtendedSchemaLive,
  ROOM_CALENDAR_POOL_LABELS,
  ROOM_POOL_ROLE_LABELS,
  updateRoom,
  type RoomCalendarPool,
  type RoomPoolRole,
  type TimetableRoomRecord,
} from "@/features/admin/services/roomsService";
import {
  fetchTimetableSettings,
  resolveEffectiveFridayJummahPeriod,
} from "@/features/admin/services/settingsService";
import { fetchSectionPolicies } from "@/features/admin/services/batchesService";
import { useAuth } from "@/features/auth/AuthProvider";
import { cn } from "@/lib/utils";
import { ROOM_RULES_LOCKED_REASON, useRoomRulesSchema } from "@/services/committeeRulesSchema";

type RoomFilter = "all" | "labs" | "gallery" | "active" | "inactive";

const slotEntrySchema = z.object({
  day: z.string(),
  period_idx: z.number().int().min(1).max(12).optional(),
  start: z.string().optional(),
  end: z.string().optional(),
});

const roomSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, "Enter a room identifier (e.g. RAB-302 or ACL-1).")
    .max(40, "Room identifier is too long."),
  building: z.string().trim().max(80).optional(),
  dept: z.string().trim().max(40).optional(),
  capacity: z
    .string()
    .trim()
    .refine(
      (v) =>
        v === "" ||
        (/^\d+$/.test(v) && Number.parseInt(v, 10) >= 1 && Number.parseInt(v, 10) <= 500),
      "Capacity must be between 1 and 500.",
    ),
  is_lab: z.boolean(),
  is_active: z.boolean(),
  room_pool_role: z.enum([
    "general",
    "cse_lab",
    "ecl_lab",
    "physics_lab",
    "gallery",
    "other",
  ]),
  available_slots: z.array(slotEntrySchema),
  booked_slots: z.array(slotEntrySchema),
  unavailable_days: z.array(z.string()),
  calendar_pool: z.enum(["all", "bi_semester", "tri_semester"]),
  excluded_batches_theory: z.array(z.string()),
  excluded_batches_lab: z.array(z.string()),
});

type RoomFormValues = z.infer<typeof roomSchema>;

function toFormValues(room: TimetableRoomRecord | null): RoomFormValues {
  if (!room) {
    return {
      name: "",
      building: "",
      dept: "CSE",
      capacity: "",
      is_lab: false,
      is_active: true,
      room_pool_role: "general",
      available_slots: [],
      booked_slots: [],
      unavailable_days: [],
      calendar_pool: "all",
      excluded_batches_theory: [],
      excluded_batches_lab: [],
    };
  }
  return {
    name: room.name,
    building: room.building ?? "",
    dept: room.dept ?? "",
    capacity: room.capacity !== null ? String(room.capacity) : "",
    is_lab: room.is_lab,
    is_active: room.is_active,
    room_pool_role: inferRoomPoolRole(room),
    available_slots: [...(room.available_slots ?? [])],
    booked_slots: [...(room.booked_slots ?? [])],
    unavailable_days: [...(room.unavailable_days ?? [])],
    calendar_pool: room.calendar_pool ?? "all",
    excluded_batches_theory: [...(room.excluded_batches_theory ?? [])],
    excluded_batches_lab: [...(room.excluded_batches_lab ?? [])],
  };
}

/** Another department's lab: the same type, but for lab classes. */
const OTHER_LAB = "other_lab";

const nameOf = (r: TimetableRoomRecord) => r.name;

export function ManageRoomsPage() {
  const { isDevPreview } = useAuth();
  const queryClient = useQueryClient();
  const searchInputRef = useRef<HTMLInputElement>(null);

  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<RoomFilter>("all");
  const [selectedId, setSelectedId] = useState<string | "new" | null>(null);
  const [pendingSelectId, setPendingSelectId] = useState<string | "new" | null | undefined>(
    undefined,
  );
  const [deleteIds, setDeleteIds] = useState<string[] | null>(null);

  const {
    data: rooms = [],
    isLoading,
    isError,
    error,
    refetch,
  } = useQuery({
    queryKey: ["admin-timetable-rooms", isDevPreview],
    queryFn: () => fetchRooms(isDevPreview),
    retry: false,
  });

  const extendedLiveQuery = useQuery({
    queryKey: ["admin-rooms-extended-live", isDevPreview],
    queryFn: () => isRoomExtendedSchemaLive(isDevPreview),
    retry: false,
  });
  const isExtendedLive = extendedLiveQuery.data ?? false;

  // Slot pickers mark the configured Jummah period, not a fixed one.
  const settingsQuery = useQuery({
    queryKey: ["admin-timetable-settings", isDevPreview],
    queryFn: () => fetchTimetableSettings(isDevPreview),
    retry: false,
  });
  const roomRulesLive = useRoomRulesSchema(isDevPreview) ?? false;
  const sectionsQuery = useQuery({
    queryKey: ["admin-section-policies", isDevPreview],
    queryFn: () => fetchSectionPolicies(isDevPreview),
    retry: false,
  });
  const batches = useMemo(
    () =>
      [...new Set((sectionsQuery.data?.sections ?? []).map((s) => s.batch))].sort((a, b) =>
        a.localeCompare(b, undefined, { numeric: true }),
      ),
    [sectionsQuery.data],
  );
  // Set on each teacher's own page; shown here so a full room can be explained.
  const facultyQuery = useQuery({
    queryKey: ["admin-timetable-faculty", isDevPreview],
    queryFn: () => fetchFaculty(isDevPreview),
    retry: false,
  });
  const jummahPeriod = settingsQuery.data
    ? resolveEffectiveFridayJummahPeriod(settingsQuery.data)
    : undefined;
  const [showBookedSlotsPicker, setShowBookedSlotsPicker] = useState(false);

  const selectedRoom = useMemo(
    () =>
      selectedId && selectedId !== "new"
        ? rooms.find((r) => r.id === selectedId) ?? null
        : null,
    [rooms, selectedId],
  );

  const requestedBy = selectedRoom
    ? (facultyQuery.data ?? [])
        .filter(
          (f) =>
            f.is_active &&
            [...(f.required_rooms_theory ?? []), ...(f.required_rooms_lab ?? [])].includes(
              selectedRoom.name,
            ),
        )
        .map((f) => f.acronym)
    : [];

  const form = useForm<RoomFormValues>({
    resolver: zodResolver(roomSchema),
    defaultValues: toFormValues(null),
  });

  const {
    register,
    control,
    watch,
    setValue,
    handleSubmit,
    reset,
    formState: { errors, isDirty },
  } = form;

  const watchedPoolRole = watch("room_pool_role");
  const watchedIsLab = watch("is_lab");
  const watchedAvailableSlots = watch("available_slots");
  const watchedBookedSlots = watch("booked_slots");
  const watchedUnavailableDays = watch("unavailable_days");

  const toggleUnavailableDay = (day: string) => {
    const exists = watchedUnavailableDays.includes(day);
    const next = exists
      ? watchedUnavailableDays.filter((d) => d !== day)
      : ACADEMIC_WEEK_DAYS.filter(
          (d) => d === day || watchedUnavailableDays.includes(d),
        );
    setValue("unavailable_days", [...next], { shouldDirty: true });
  };

  const openInspector = (target: string | "new" | null) => {
    if (isDirty && target !== selectedId) {
      setPendingSelectId(target);
      return;
    }
    setSelectedId(target);
    if (target === "new") {
      reset(toFormValues(null));
      setShowBookedSlotsPicker(false);
    } else if (target) {
      const rec = rooms.find((r) => r.id === target) ?? null;
      reset(toFormValues(rec));
      setShowBookedSlotsPicker((rec?.booked_slots?.length ?? 0) > 0);
    }
  };

  useOpenFromUrl(rooms, nameOf, (r) => openInspector(r.id));

  useWorkspaceShortcuts({
    searchInputRef,
    onEscape: () => {
      if (selectedId !== null && pendingSelectId === undefined && deleteIds === null) {
        openInspector(null);
      }
    },
  });

  const saveMutation = useMutation({
    mutationFn: async (values: RoomFormValues) => {
      const parsedCap =
        values.capacity.trim() !== ""
          ? Number.parseInt(values.capacity.trim(), 10)
          : null;
      const input = {
        name: values.name,
        building: values.building ?? null,
        dept: values.dept ?? null,
        capacity: parsedCap,
        is_lab: values.is_lab,
        is_gallery: values.room_pool_role === "gallery",
        is_active: values.is_active,
        room_pool_role: values.room_pool_role as RoomPoolRole,
        available_slots: values.available_slots as SlotMatrixEntry[],
        booked_slots: values.booked_slots as SlotMatrixEntry[],
        unavailable_days: values.unavailable_days,
        calendar_pool: values.calendar_pool as RoomCalendarPool,
        excluded_batches_theory: values.excluded_batches_theory,
        excluded_batches_lab: values.excluded_batches_lab,
      };
      if (selectedId === "new" || !selectedId) {
        return createRoom(input, isDevPreview);
      }
      return updateRoom(selectedId, input, isDevPreview);
    },
    onSuccess: (saved) => {
      queryClient.setQueryData<TimetableRoomRecord[]>(
        ["admin-timetable-rooms", isDevPreview],
        (prev) => {
          if (!prev) return [saved];
          const idx = prev.findIndex((r) => r.id === saved.id);
          if (idx === -1) {
            return [...prev, saved].sort((a, b) => a.name.localeCompare(b.name));
          }
          const next = [...prev];
          next[idx] = saved;
          return next.sort((a, b) => a.name.localeCompare(b.name));
        },
      );
      void queryClient.invalidateQueries({ queryKey: ["admin-timetable-rooms"] });
      void queryClient.invalidateQueries({ queryKey: ["admin-dashboard-counts"] });
      void queryClient.invalidateQueries({
        queryKey: ["admin-engine-baseline-config"],
      });
      setSelectedId(saved.id);
      reset(toFormValues(saved));
      toast.success(`Saved room ${saved.name}`);
    },
    onError: (err) => {
      toast.error("Could not save room", {
        description: err instanceof Error ? err.message : "Database write failed.",
      });
    },
  });

  const bulkStatusMutation = useMutation({
    mutationFn: ({ ids, isActive }: { ids: string[]; isActive: boolean }) =>
      bulkSetRoomsActive(ids, isActive, isDevPreview),
    onSuccess: (_, vars) => {
      void queryClient.invalidateQueries({ queryKey: ["admin-timetable-rooms"] });
      void queryClient.invalidateQueries({ queryKey: ["admin-dashboard-counts"] });
      void queryClient.invalidateQueries({
        queryKey: ["admin-engine-baseline-config"],
      });
      toast.success(
        `${vars.ids.length} room${vars.ids.length > 1 ? "s" : ""} marked ${vars.isActive ? "active" : "inactive"}`,
      );
    },
    onError: (err) => {
      toast.error("Bulk update failed", {
        description: err instanceof Error ? err.message : "Update failed.",
      });
    },
  });

  const toggleRoomActiveMutation = useMutation({
    mutationFn: ({ id, isActive }: { id: string; isActive: boolean; name: string }) =>
      bulkSetRoomsActive([id], isActive, isDevPreview),
    onMutate: async ({ id, isActive }) => {
      const qKey = ["admin-timetable-rooms", isDevPreview];
      await queryClient.cancelQueries({ queryKey: qKey });
      const previous = queryClient.getQueryData<TimetableRoomRecord[]>(qKey);
      if (previous) {
        queryClient.setQueryData<TimetableRoomRecord[]>(
          qKey,
          previous.map((r) => (r.id === id ? { ...r, is_active: isActive } : r)),
        );
      }
      return { previous, qKey };
    },
    onError: (err, _vars, ctx) => {
      if (ctx?.previous) {
        queryClient.setQueryData(ctx.qKey, ctx.previous);
      }
      toast.error("Could not update room status", {
        description: err instanceof Error ? err.message : "Database write failed.",
      });
    },
    onSuccess: (_data, vars) => {
      void queryClient.invalidateQueries({ queryKey: ["admin-timetable-rooms"] });
      void queryClient.invalidateQueries({ queryKey: ["admin-dashboard-counts"] });
      void queryClient.invalidateQueries({
        queryKey: ["admin-engine-baseline-config"],
      });
      toast.success(
        `${vars.name} marked ${vars.isActive ? "active" : "inactive"}`,
      );
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (ids: string[]) => deleteRooms(ids, isDevPreview),
    onSuccess: (_, ids) => {
      void queryClient.invalidateQueries({ queryKey: ["admin-timetable-rooms"] });
      void queryClient.invalidateQueries({ queryKey: ["admin-dashboard-counts"] });
      void queryClient.invalidateQueries({
        queryKey: ["admin-engine-baseline-config"],
      });
      if (selectedId && ids.includes(selectedId)) {
        setSelectedId(null);
        reset(toFormValues(null));
      }
      setDeleteIds(null);
      toast.success(`Removed ${ids.length} room${ids.length > 1 ? "s" : ""}`);
    },
    onError: (err) => {
      toast.error("Could not delete rooms", {
        description: err instanceof Error ? err.message : "Delete failed.",
      });
    },
  });

  const filterCounts = useMemo(() => {
    const labs = rooms.filter((r) => r.is_lab).length;
    const gallery = rooms.filter((r) => r.is_gallery).length;
    const active = rooms.filter((r) => r.is_active).length;
    const inactive = rooms.filter((r) => !r.is_active).length;
    return {
      all: rooms.length,
      labs,
      gallery,
      active,
      inactive,
    };
  }, [rooms]);

  const poolSummary = useMemo(() => {
    let generalCount = 0;
    let generalSeats = 0;
    let galleryCount = 0;
    let gallerySeats = 0;
    let cseLabCount = 0;
    let cseLabSeats = 0;
    let eclLabCount = 0;
    let eclLabSeats = 0;
    let physicsLabCount = 0;
    let physicsLabSeats = 0;
    let inactiveCount = 0;

    for (const r of rooms) {
      const cap = r.capacity ?? 0;
      if (!r.is_active) inactiveCount += 1;
      const role = inferRoomPoolRole(r);
      if (role === "cse_lab") {
        cseLabCount += 1;
        cseLabSeats += cap;
      } else if (role === "ecl_lab") {
        eclLabCount += 1;
        eclLabSeats += cap;
      } else if (role === "physics_lab") {
        physicsLabCount += 1;
        physicsLabSeats += cap;
      } else if (role === "gallery") {
        galleryCount += 1;
        gallerySeats += cap;
      } else {
        generalCount += 1;
        generalSeats += cap;
      }
    }
    return {
      generalCount,
      generalSeats,
      galleryCount,
      gallerySeats,
      cseLabCount,
      cseLabSeats,
      eclLabCount,
      eclLabSeats,
      physicsLabCount,
      physicsLabSeats,
      inactiveCount,
    };
  }, [rooms]);

  const filteredRooms = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rooms.filter((r) => {
      if (filter === "labs" && !r.is_lab) return false;
      if (filter === "gallery" && !r.is_gallery) return false;
      if (filter === "active" && !r.is_active) return false;
      if (filter === "inactive" && r.is_active) return false;
      if (!q) return true;
      return (
        r.name.toLowerCase().includes(q) ||
        (r.building?.toLowerCase().includes(q) ?? false) ||
        (r.dept?.toLowerCase().includes(q) ?? false)
      );
    });
  }, [filter, rooms, search]);

  const columns: DataLedgerColumn<TimetableRoomRecord>[] = [
    {
      id: "name",
      header: "Room",
      accessor: (r) => r.name,
      cell: (r) => (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="font-mono-tabular font-semibold whitespace-nowrap">
            {r.name}
          </span>
          <HoverCopyButton value={r.name} label="room code" />
          {r.calendar_pool === "tri_semester" && (
            <Badge tone="joint" mono>
              Tri-Sem
            </Badge>
          )}
          {r.calendar_pool === "bi_semester" && (
            <Badge tone="neutral" mono>
              Bi-Sem
            </Badge>
          )}
          {(r.excluded_batches_theory?.length || r.excluded_batches_lab?.length) ? (
            <Badge tone="neutral" mono>
              Not for{" "}
              {[
                ...new Set([
                  ...(r.excluded_batches_theory ?? []),
                  ...(r.excluded_batches_lab ?? []),
                ]),
              ].join(", ")}
            </Badge>
          ) : null}
          {((r.booked_slots?.length ?? 0) > 0 ||
            (r.unavailable_days?.length ?? 0) > 0) && (
            <Badge tone="conflict" mono>
              {(r.unavailable_days?.length ?? 0) > 0
                ? `${r.unavailable_days!.map((d) => d.slice(0, 3)).join("/")} Off`
                : `${r.booked_slots!.length} Booked`}
            </Badge>
          )}
        </div>
      ),
    },
    {
      id: "building",
      header: "Building",
      accessor: (r) => r.building ?? "",
      cell: (r) => (
        <span className="text-[var(--ink-secondary)]">
          {r.building ?? "—"}
        </span>
      ),
    },
    {
      id: "type",
      header: "Room Pool",
      accessor: (r) => ROOM_POOL_ROLE_LABELS[inferRoomPoolRole(r)],
      cell: (r) => {
        const role = inferRoomPoolRole(r);
        if (role === "cse_lab" || role === "ecl_lab" || role === "physics_lab") {
          const shortLabel =
            role === "ecl_lab"
              ? "ECL Lab"
              : role === "physics_lab"
                ? "Physics Lab"
                : "CSE Lab";
          return (
            <Badge tone="lab">
              <Desktop size={12} aria-hidden="true" />
              <span>{shortLabel}</span>
            </Badge>
          );
        }
        if (role === "gallery") {
          return <Badge tone="joint">Gallery</Badge>;
        }
        if (role === "other") {
          return (
            <Badge tone="neutral">
              {r.is_lab ? "Other Depts Lab" : "Other Departments"}
            </Badge>
          );
        }
        return <Badge tone="theory">General</Badge>;
      },
    },
    {
      id: "dept",
      header: "Dept",
      accessor: (r) => r.dept ?? "",
      cell: (r) => (
        <span className="font-mono-tabular text-[12.5px]">
          {r.dept ?? "Shared"}
        </span>
      ),
    },
    {
      id: "capacity",
      header: "Capacity",
      align: "right",
      accessor: (r) => r.capacity ?? 0,
      cell: (r) => (
        <span className="font-mono-tabular">
          {r.capacity !== null ? r.capacity : "—"}
        </span>
      ),
    },
    {
      id: "is_active",
      header: "Pool Status",
      accessor: (r) => (r.is_active ? "Active" : "Inactive"),
      cell: (r) => (
        <div
          className="flex items-center gap-2"
          onClick={(e) => e.stopPropagation()}
        >
          <Switch
            checked={r.is_active}
            aria-label={`Toggle ${r.name} active`}
            disabled={toggleRoomActiveMutation.isPending}
            onCheckedChange={(checked) =>
              toggleRoomActiveMutation.mutate({
                id: r.id,
                name: r.name,
                isActive: checked,
              })
            }
          />
          {!r.is_active ? (
            <Badge tone="neutral" mono>
              Inactive
            </Badge>
          ) : (
            <span className="font-mono-tabular text-[11.5px] text-[var(--ink-muted)]">
              —
            </span>
          )}
        </div>
      ),
    },
  ];

  const bulkActions: BulkActionItem[] = [
    {
      id: "activate",
      label: "Activate",
      tone: "pine",
      disabled: bulkStatusMutation.isPending,
      onAction: (ids) => bulkStatusMutation.mutate({ ids, isActive: true }),
    },
    {
      id: "deactivate",
      label: "Deactivate",
      tone: "secondary",
      disabled: bulkStatusMutation.isPending,
      onAction: (ids) => bulkStatusMutation.mutate({ ids, isActive: false }),
    },
    {
      id: "delete",
      label: "Delete",
      tone: "destructive",
      disabled: deleteMutation.isPending,
      onAction: (ids) => setDeleteIds(ids),
    },
  ];

  return (
    <div className="flex flex-col gap-5">
      <AdminPageHeader
        title="Room & Lab Pools"
        subtitle="Manage lecture rooms, gallery halls, computer labs, capacities, and availability for semester scheduling."
        count={rooms.length}
        countLabel="rooms"
        actions={
          <Button
            variant="primary"
            size="md"
            onClick={() => openInspector("new")}
          >
            <Plus size={15} aria-hidden="true" />
            <span>Add Room</span>
          </Button>
        }
      />

      {isDevPreview && (
        <div
          role="status"
          className="flex items-center gap-2 rounded-[var(--r-card)] border border-[var(--accent-brand-border)] bg-[var(--accent-brand-soft)] px-4 py-2.5 text-[12.5px] text-[var(--accent-brand)]"
        >
          <Info size={16} className="shrink-0" aria-hidden="true" />
          <span>
            Illustrative preview — disconnected from live Supabase &amp; FastAPI
            backends. Edits remain local to this browser session.
          </span>
        </div>
      )}

      {/* Unified 5-Pool Capacity Summary Strip */}
      {rooms.length > 0 && (
        <div
          data-testid="rooms-capacity-strip"
          className="ledger-card flex flex-wrap items-center gap-x-5 gap-y-2 px-4 py-2.5 text-[12px]"
        >
          <span className="font-mono-tabular text-[var(--ink-primary)]">
            <strong>General:</strong> {poolSummary.generalCount} ·{" "}
            {poolSummary.generalSeats} seats
          </span>
          <span className="font-mono-tabular text-[var(--ink-primary)]">
            <strong>Galleries:</strong> {poolSummary.galleryCount} ·{" "}
            {poolSummary.gallerySeats} seats
          </span>
          <span className="font-mono-tabular text-[var(--ink-primary)]">
            <strong>CSE Labs:</strong> {poolSummary.cseLabCount} ·{" "}
            {poolSummary.cseLabSeats} seats
          </span>
          <span className="font-mono-tabular text-[var(--ink-primary)]">
            <strong>ECL Labs:</strong> {poolSummary.eclLabCount} ·{" "}
            {poolSummary.eclLabSeats} seats
          </span>
          <span className="font-mono-tabular text-[var(--ink-primary)]">
            <strong>Physics Labs:</strong> {poolSummary.physicsLabCount} ·{" "}
            {poolSummary.physicsLabSeats} seats
          </span>
          <span className="font-mono-tabular text-[var(--ink-muted)]">
            Inactive: {poolSummary.inactiveCount}
          </span>
        </div>
      )}

      {/* Uniform 36px Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
          <div className="relative flex w-full max-w-[280px] items-center">
            <MagnifyingGlass
              size={15}
              className="pointer-events-none absolute left-3 text-[var(--ink-muted)]"
              aria-hidden="true"
            />
            <input
              ref={searchInputRef}
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search rooms (press /)"
              aria-label="Search rooms"
              className="h-[36px] w-full rounded-[var(--r-control)] border border-[var(--border-control)] bg-[var(--bg-elevated)] pl-9 pr-3 text-[13px] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:border-[var(--accent-brand)]"
            />
          </div>

          <AnimatedTabs<RoomFilter>
            value={filter}
            onValueChange={setFilter}
            ariaLabel="Filter rooms"
            idPrefix="rooms-filter"
            variant="pill"
            tabs={[
              { value: "all", label: `All (${filterCounts.all})` },
              { value: "labs", label: `Labs (${filterCounts.labs})` },
              { value: "gallery", label: `Gallery (${filterCounts.gallery})` },
              { value: "active", label: `Active (${filterCounts.active})` },
              { value: "inactive", label: `Inactive (${filterCounts.inactive})` },
            ]}
          />
        </div>
      </div>

      {/* Main Master-Detail Workspace */}
      <MasterDetailShell
        detailOpen={selectedId !== null}
        onRequestClose={() => openInspector(null)}
        detailTitle={
          selectedId === "new"
            ? "Add Room or Lab"
            : selectedRoom
              ? `Edit ${selectedRoom.name}`
              : "Room Details"
        }
        detailSubtitle="Persisted baseline attributes (building, lab/gallery flags, capacity, status)"
        master={
          isLoading ? (
            <LedgerTableSkeleton label="Loading room pools" />
          ) : isError ? (
            <LedgerErrorRecovery
              title="Could not load room pools"
              message={
                error instanceof Error
                  ? error.message
                  : "Failed to read rooms from Supabase."
              }
              onRetry={() => void refetch()}
            />
          ) : rooms.length === 0 ? (
            <LedgerEmptyState
              icon={<Buildings size={20} aria-hidden="true" />}
              title="No rooms configured yet"
              description="Add lecture rooms, gallery halls, and computing labs with capacities and department tags before generating a semester routine."
              actionLabel="Add First Room"
              onAction={() => openInspector("new")}
            />
          ) : filteredRooms.length === 0 ? (
            <LedgerFilterEmpty
              onReset={() => {
                setSearch("");
                setFilter("all");
              }}
            />
          ) : (
            <DataLedgerTable
              ariaLabel="Campus rooms and labs"
              data={filteredRooms}
              columns={columns}
              getRowId={(r) => r.id}
              selectedRowId={selectedId}
              onRowClick={(r) => openInspector(r.id)}
              isInactiveRow={(r) => !r.is_active}
              bulkActions={bulkActions}
              renderRowActions={(r) => (
                <>
                  <button
                    type="button"
                    aria-label={`Edit ${r.name}`}
                    onClick={() => openInspector(r.id)}
                    className="inline-flex h-7 w-7 items-center justify-center rounded-[5px] text-[var(--ink-secondary)] hover:bg-[var(--surface-active)] hover:text-[var(--ink-primary)]"
                  >
                    <PencilSimple size={14} aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    aria-label={`Delete ${r.name}`}
                    onClick={() => setDeleteIds([r.id])}
                    className="inline-flex h-7 w-7 items-center justify-center rounded-[5px] text-[var(--sem-conflict-ink)] hover:bg-[var(--sem-conflict-bg)]"
                  >
                    <Trash size={14} aria-hidden="true" />
                  </button>
                </>
              )}
            />
          )
        }
        detail={
          <form
            id="room-inspector-form"
            onSubmit={handleSubmit((vals) => {
              if (saveMutation.isPending) return;
              saveMutation.mutate(vals);
            })}
            className="flex flex-col gap-4"
            noValidate
          >
            {selectedId && selectedId !== "new" && selectedRoom && (
              <div className="flex items-center justify-between gap-2 rounded-[var(--r-control)] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2">
                <span className="font-mono-tabular text-[12px] text-[var(--ink-secondary)]">
                  Inspect weekly placements
                </span>
                <Link
                  to={`/admin/timetable/grid?lens=room&entity=${encodeURIComponent(selectedRoom.name)}&from=rooms`}
                  data-testid="view-room-schedule-link"
                  className="inline-flex items-center gap-1 text-[12px] font-semibold text-[var(--accent-brand)] no-underline hover:underline"
                >
                  <span>View Room Schedule</span>
                  <ArrowRight size={13} aria-hidden="true" />
                </Link>
              </div>
            )}

            {saveMutation.isError && (
              <div
                role="alert"
                className="rounded-[var(--r-control)] border border-[var(--sem-conflict-border)] bg-[var(--sem-conflict-bg)] px-3 py-2.5 text-[12.5px] text-[var(--sem-conflict-ink)]"
              >
                {saveMutation.error instanceof Error
                  ? saveMutation.error.message
                  : "Save failed."}
              </div>
            )}

            <div className="flex flex-col gap-1.5">
              <label
                htmlFor="room-name"
                className="text-[12.5px] font-semibold text-[var(--ink-primary)]"
              >
                Room Code
              </label>
              <input
                id="room-name"
                type="text"
                placeholder="e.g. RAB-302 or ACL-1"
                aria-invalid={Boolean(errors.name)}
                {...register("name")}
                className="font-mono-tabular h-[40px] rounded-[var(--r-control)] border border-[var(--border-control)] bg-[var(--bg-elevated)] px-3 text-[13.5px] text-[var(--ink-primary)] uppercase focus:border-[var(--accent-brand)]"
              />
              {errors.name && (
                <p className="text-[12px] font-medium text-[var(--sem-conflict-ink)]">
                  {errors.name.message}
                </p>
              )}
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="flex flex-col gap-1.5">
                <label
                  htmlFor="room-building"
                  className="text-[12.5px] font-semibold text-[var(--ink-primary)]"
                >
                  Building
                </label>
                <input
                  id="room-building"
                  type="text"
                  placeholder="e.g. RAB, RKB, Academic 2"
                  {...register("building")}
                  className="h-[40px] rounded-[var(--r-control)] border border-[var(--border-control)] bg-[var(--bg-elevated)] px-3 text-[13.5px] text-[var(--ink-primary)] focus:border-[var(--accent-brand)]"
                />
              </div>

              <div className="flex flex-col gap-1.5">
                <label
                  htmlFor="room-capacity"
                  className="text-[12.5px] font-semibold text-[var(--ink-primary)]"
                >
                  Seat Capacity
                </label>
                <input
                  id="room-capacity"
                  type="number"
                  min={1}
                  max={500}
                  placeholder="45"
                  aria-invalid={Boolean(errors.capacity)}
                  {...register("capacity")}
                  className="font-mono-tabular h-[40px] rounded-[var(--r-control)] border border-[var(--border-control)] bg-[var(--bg-elevated)] px-3 text-[13.5px] text-[var(--ink-primary)] focus:border-[var(--accent-brand)]"
                />
                {errors.capacity && (
                  <p className="text-[12px] font-medium text-[var(--sem-conflict-ink)]">
                    {errors.capacity.message}
                  </p>
                )}
              </div>
            </div>

            <div className="flex flex-col gap-1.5">
              <label
                htmlFor="room-dept"
                className="text-[12.5px] font-semibold text-[var(--ink-primary)]"
              >
                Home Department
              </label>
              <input
                id="room-dept"
                list="room-dept-suggestions"
                placeholder="CSE, EEE, or blank if shared"
                {...register("dept")}
                className="h-[40px] rounded-[var(--r-control)] border border-[var(--border-control)] bg-[var(--bg-elevated)] px-3 text-[13.5px] text-[var(--ink-primary)] focus:border-[var(--accent-brand)]"
              />
              <datalist id="room-dept-suggestions">
                {INSTITUTIONAL_DEPARTMENTS.map((d) => (
                  <option key={d} value={d} />
                ))}
              </datalist>
            </div>

            <div className="flex flex-col gap-1.5">
              <div className="flex flex-wrap items-center gap-2">
                <label
                  htmlFor="room-type"
                  className="text-[12.5px] font-semibold text-[var(--ink-primary)]"
                >
                  Room Type
                </label>
                <RuleBadge rule="RM-01" />
              </div>
              <select
                id="room-type"
                value={watchedPoolRole === "other" && watchedIsLab ? OTHER_LAB : watchedPoolRole}
                onChange={(e) => {
                  const lab = e.target.value === OTHER_LAB;
                  const role = lab ? "other" : (e.target.value as RoomPoolRole);
                  setValue("room_pool_role", role, { shouldDirty: true });
                  setValue("is_lab", lab || role.endsWith("_lab"), { shouldDirty: true });
                }}
                className="h-[40px] rounded-[var(--r-control)] border border-[var(--border-control)] bg-[var(--bg-elevated)] px-2.5 text-[13px] text-[var(--ink-primary)] focus:border-[var(--accent-brand)]"
              >
                {(Object.entries(ROOM_POOL_ROLE_LABELS) as [RoomPoolRole, string][]).map(
                  ([role, label]) => (
                    <option key={role} value={role}>
                      {role === "other" ? `${label}, Classroom` : label}
                    </option>
                  ),
                )}
                <option value={OTHER_LAB}>{`${ROOM_POOL_ROLE_LABELS.other}, Lab`}</option>
              </select>
              {watchedPoolRole === "other" && (
                <p className="text-[12px] leading-[1.45] text-[var(--ink-secondary)]">
                  Used only for classes our teachers take for other departments, and only when those
                  are switched on in Settings. CSE classes are never placed here.
                </p>
              )}
            </div>

            <div className="divide-y divide-[var(--border-subtle)] rounded-[var(--r-control)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3.5">
              <label
                htmlFor="room-is-active"
                className="flex cursor-pointer items-center justify-between gap-3 py-3 text-[13px]"
              >
                <div>
                  <div className="font-medium text-[var(--ink-primary)]">
                    Active in Solver Pool
                  </div>
                  <div className="text-[11.5px] text-[var(--ink-muted)]">
                    Inactive rooms stay archived without deletion
                  </div>
                </div>
                <Controller
                  name="is_active"
                  control={control}
                  render={({ field }) => (
                    <Switch
                      id="room-is-active"
                      checked={field.value}
                      onCheckedChange={field.onChange}
                    />
                  )}
                />
              </label>
            </div>

            {isExtendedLive ? (
              <div className="flex flex-col gap-3">
                <div className="flex flex-col gap-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <label
                      htmlFor="room-calendar-pool"
                      className="text-[12.5px] font-semibold text-[var(--ink-primary)]"
                    >
                      Semester Calendar Pool Designation
                    </label>
                    <RuleBadge rule="RM-07" />
                  </div>
                  <Controller
                    name="calendar_pool"
                    control={control}
                    render={({ field }) => (
                      <select
                        id="room-calendar-pool"
                        data-testid="room-calendar-pool"
                        value={field.value}
                        onChange={(e) =>
                          field.onChange(e.target.value as RoomCalendarPool)
                        }
                        className="h-[38px] rounded-[var(--r-control)] border border-[var(--border-control)] bg-[var(--bg-elevated)] px-2.5 text-[12.5px] focus:border-[var(--accent-brand)]"
                      >
                        {(
                          Object.entries(ROOM_CALENDAR_POOL_LABELS) as [
                            RoomCalendarPool,
                            string,
                          ][]
                        ).map(([pool, label]) => (
                          <option key={pool} value={pool}>
                            {label}
                          </option>
                        ))}
                      </select>
                    )}
                  />
                </div>

                <div className="space-y-3 rounded-[var(--r-control)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3">
                  <div className="space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2 text-[12.5px] font-semibold text-[var(--ink-primary)]">
                      Not for these batches
                      <RuleBadge rule="RM-10" />
                    </div>
                    <p className="text-[11.5px] text-[var(--ink-muted)]">
                      {roomRulesLive
                        ? "Keep these batches out of this room."
                        : ROOM_RULES_LOCKED_REASON}
                    </p>
                  </div>
                  {(
                    [
                      ["excluded_batches_theory", "For theory"],
                      ["excluded_batches_lab", "For labs"],
                    ] as const
                  ).map(([name, label]) => (
                    <div key={name} className="flex flex-col gap-1.5">
                      <label
                        htmlFor={`room-${name}`}
                        className="text-[12px] font-medium text-[var(--ink-primary)]"
                      >
                        {label}
                      </label>
                      <Controller
                        name={name}
                        control={control}
                        render={({ field }) => (
                          <ListPicker
                            id={`room-${name}`}
                            testId={`room-${name}`}
                            value={field.value}
                            options={batches}
                            disabled={!roomRulesLive}
                            addLabel="Add a batch"
                            onChange={field.onChange}
                          />
                        )}
                      />
                    </div>
                  ))}
                </div>

                {requestedBy.length > 0 && (
                  <p data-testid="room-requested-by" className="text-[12px] text-[var(--ink-secondary)]">
                    Requested by{" "}
                    {requestedBy.map((acronym, i) => (
                      <span key={acronym}>
                        {i > 0 && ", "}
                        <Link
                          to={`/admin/timetable/faculty?edit=${encodeURIComponent(acronym)}`}
                          className="font-mono-tabular font-semibold text-[var(--accent-brand)] no-underline hover:underline"
                        >
                          {acronym}
                        </Link>
                      </span>
                    ))}
                    . Others may use the room when it is free.
                  </p>
                )}

                {/* Whole-Day Unavailability (e.g. RAB-111 Weekday-Only -> Fri, Sat Off) */}
                <div className="flex flex-col gap-2 rounded-[var(--r-control)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="flex flex-wrap items-center gap-2 text-[12.5px] font-semibold text-[var(--ink-primary)]">
                        Unavailable Days (Whole-Day Closed)
                        <RuleBadge rule="RM-05" />
                      </div>
                      <div className="text-[11.5px] text-[var(--ink-muted)]">
                        Mark days when this room/lab cannot be scheduled (e.g. Fri–Sat for weekday-only rooms).
                      </div>
                    </div>
                    <button
                      type="button"
                      data-testid="room-weekends-off-preset"
                      onClick={() =>
                        setValue("unavailable_days", ["Friday", "Saturday"], {
                          shouldDirty: true,
                        })
                      }
                      className="rounded-[var(--r-control)] border border-[var(--border-control)] bg-[var(--bg-elevated)] px-2 py-1 text-[11px] font-medium text-[var(--ink-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--ink-primary)]"
                    >
                      Weekday Only (Fri–Sat Off)
                    </button>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {ACADEMIC_WEEK_DAYS.map((day) => {
                      const isClosed = watchedUnavailableDays.includes(day);
                      return (
                        <button
                          key={day}
                          type="button"
                          data-testid={`room-unavail-${day.toLowerCase()}`}
                          aria-pressed={isClosed}
                          onClick={() => toggleUnavailableDay(day)}
                          className={cn(
                            "h-[32px] rounded-[var(--r-control)] border px-2.5 text-[11.5px] font-medium transition-colors",
                            isClosed
                              ? "border-[var(--sem-conflict-border)] bg-[var(--sem-conflict-bg)] font-semibold text-[var(--sem-conflict-ink)]"
                              : "border-[var(--border-control)] bg-[var(--bg-elevated)] text-[var(--ink-secondary)] hover:bg-[var(--surface-hover)]",
                          )}
                        >
                          {day.slice(0, 3)}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Booked / Unavailable Day+Slot Cells (Hard Exclusion) */}
                <div className="space-y-2">
                  <label
                    className={cn(
                      "flex cursor-pointer items-center justify-between gap-3 rounded-[var(--r-control)] border px-3 py-2 text-[12.5px] transition-colors",
                      showBookedSlotsPicker || watchedBookedSlots.length > 0
                        ? "border-[var(--sem-conflict-border)] bg-[var(--sem-conflict-bg)]/40 text-[var(--ink-primary)]"
                        : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--ink-muted)]",
                    )}
                  >
                    <span className="flex flex-wrap items-center gap-2">
                      Room / Lab Booked Slots — Hard Exclusion ({watchedBookedSlots.length})
                      <RuleBadge rule="RM-05" />
                    </span>
                    <input
                      type="checkbox"
                      data-testid="toggle-room-booked-slots"
                      checked={
                        showBookedSlotsPicker || watchedBookedSlots.length > 0
                      }
                      onChange={(e) =>
                        setShowBookedSlotsPicker(e.target.checked)
                      }
                      className="h-3.5 w-3.5 accent-[var(--accent-brand)]"
                    />
                  </label>
                  {(showBookedSlotsPicker || watchedBookedSlots.length > 0) && (
                    <DaySlotMatrixPicker
                      jummahPeriod={jummahPeriod}
                      testId="room-booked-slots"
                      label="Booked / Unavailable Slots (Hard Block)"
                      ruleId="RM-05"
                      description="Click specific day+period cells reserved by other departments (e.g. Mon P2, Thu P4). Excluded from CP-SAT capacity and room assignment."
                      disabledDays={watchedUnavailableDays}
                      value={watchedBookedSlots}
                      onChange={(next) =>
                        setValue("booked_slots", next, { shouldDirty: true })
                      }
                      tone="conflict"
                    />
                  )}
                </div>

                <div className="space-y-2">
                  <DaySlotMatrixPicker
                    jummahPeriod={jummahPeriod}
                    testId="room-shared-lab-windows"
                    label={
                      watchedPoolRole === "ecl_lab"
                        ? "ECL Lab Approved EEE Windows"
                        : watchedPoolRole === "physics_lab"
                          ? "Physics Lab Approved Windows"
                          : `${ROOM_POOL_ROLE_LABELS[watchedPoolRole]} Availability Windows (Optional)`
                    }
                    ruleId={
                      watchedPoolRole === "ecl_lab"
                        ? "RM-03"
                        : watchedPoolRole === "physics_lab"
                          ? "RM-04"
                          : "RM-05"
                    }
                    description={
                      watchedPoolRole === "ecl_lab" ||
                      watchedPoolRole === "physics_lab"
                        ? "Declare explicit slot windows available for CSE scheduling."
                        : "Optional: restrict this room to specific slots, or leave empty to keep open across all active teaching slots."
                    }
                    disabledDays={watchedUnavailableDays}
                    value={watchedAvailableSlots}
                    onChange={(next) =>
                      setValue("available_slots", next, { shouldDirty: true })
                    }
                    tone={
                      watchedPoolRole === "ecl_lab" ||
                      watchedPoolRole === "physics_lab" ||
                      watchedPoolRole === "cse_lab"
                        ? "lab"
                        : "brand"
                    }
                  />
                  {(watchedPoolRole === "ecl_lab" ||
                    watchedPoolRole === "physics_lab") &&
                    watchedAvailableSlots.length === 0 && (
                      <div
                        role="status"
                        className="rounded-[var(--r-control)] border border-[var(--sem-conflict-border)] bg-[var(--sem-conflict-bg)] px-3 py-2 text-[12px] text-[var(--sem-conflict-ink)]"
                      >
                        Blocker: {watchedPoolRole === "ecl_lab" ? "ECL" : "Physics"} lab
                        rooms require at least 1 declared slot window before solve.
                      </div>
                    )}
                </div>
              </div>
            ) : (
              <StagedFeatureNotice
                title="Extended Room Availability Windows"
                description="Custom lab time-slot availability windows and term-specific room pools are not enabled on this environment and are omitted when saving."
              />
            )}

            <StickyDirtyBar
              docked
              isDirty={isDirty}
              isSaving={saveMutation.isPending}
              formId="room-inspector-form"
              saveLabel={selectedId === "new" ? "Create Room" : "Save Room"}
              onDiscard={() => {
                if (selectedId === "new") {
                  setSelectedId(null);
                  reset(toFormValues(null));
                } else {
                  reset(toFormValues(selectedRoom));
                }
              }}
            />
          </form>
        }
      />

      {/* Dirty Discard Confirmation */}
      <ConfirmDialog
        open={pendingSelectId !== undefined}
        onOpenChange={(open) => {
          if (!open) setPendingSelectId(undefined);
        }}
        title="Discard unsaved room edits?"
        description="You have unsaved changes in the Room Inspector. Discard those edits before switching or closing?"
        confirmLabel="Discard Changes"
        tone="destructive"
        onConfirm={() => {
          const target = pendingSelectId ?? null;
          setPendingSelectId(undefined);
          setSelectedId(target);
          if (target === "new") {
            reset(toFormValues(null));
          } else if (target) {
            const rec = rooms.find((r) => r.id === target) ?? null;
            reset(toFormValues(rec));
          } else {
            reset(toFormValues(null));
          }
        }}
      />

      {/* Delete Confirmation */}
      <ConfirmDialog
        open={deleteIds !== null}
        onOpenChange={(open) => {
          if (!open) setDeleteIds(null);
        }}
        title={`Delete ${deleteIds?.length ?? 0} room${(deleteIds?.length ?? 0) === 1 ? "" : "s"}?`}
        description="This permanently deletes the selected room inventory row from the baseline configuration."
        confirmLabel="Delete"
        tone="destructive"
        isPending={deleteMutation.isPending}
        onConfirm={() => {
          if (deleteIds) deleteMutation.mutate(deleteIds);
        }}
      />
    </div>
  );
}
