export type CapabilityGroup =
  | "operations"
  | "configuration"
  | "directory";

export type CapabilityIconKey =
  | "dashboard"
  | "routine"
  | "matrix"
  | "rules"
  | "courses"
  | "batches"
  | "rooms"
  | "faculty"
  | "assignments"
  | "settings"
  | "broadcast"
  | "users"
  | "resources"
  | "profile";

export interface CapabilityDescriptor {
  id: string;
  path: string;
  label: string;
  pageTitle: string;
  group: CapabilityGroup;
  iconKey: CapabilityIconKey;
}

export const CAPABILITY_REGISTRY: readonly CapabilityDescriptor[] = [
  {
    id: "admin.dashboard",
    path: "/admin/dashboard",
    label: "Dashboard",
    pageTitle: "Routine Command Center",
    group: "operations",
    iconKey: "dashboard",
  },
  {
    id: "admin.routine",
    path: "/admin/routine",
    label: "Routine Operations",
    pageTitle: "Routine Operations",
    group: "operations",
    iconKey: "routine",
  },
  {
    id: "admin.routine-grid",
    path: "/admin/timetable/grid",
    label: "Routine Matrix",
    pageTitle: "Operational Routine Matrix",
    group: "operations",
    iconKey: "matrix",
  },
  {
    id: "admin.scheduling",
    path: "/admin/scheduling",
    label: "Committee Rules",
    pageTitle: "Committee Rules",
    group: "configuration",
    iconKey: "rules",
  },
  {
    id: "admin.rooms",
    path: "/admin/timetable/rooms",
    label: "Room Pools",
    pageTitle: "Room & Lab Pools",
    group: "configuration",
    iconKey: "rooms",
  },
  {
    id: "admin.faculty",
    path: "/admin/timetable/faculty",
    label: "Faculty",
    pageTitle: "Faculty & Off-Day Bounds",
    group: "configuration",
    iconKey: "faculty",
  },
  {
    id: "admin.course-assignments",
    path: "/admin/timetable/course-assignments",
    label: "Course Assignments",
    pageTitle: "Course Assignments",
    group: "configuration",
    iconKey: "assignments",
  },
  {
    id: "admin.settings",
    path: "/admin/timetable/settings",
    label: "Timetable Settings",
    pageTitle: "Timetable Settings",
    group: "configuration",
    iconKey: "settings",
  },
  {
    id: "admin.courses",
    path: "/admin/timetable/courses",
    label: "Courses",
    pageTitle: "Courses Catalog",
    group: "configuration",
    iconKey: "courses",
  },
  {
    id: "admin.batches",
    path: "/admin/timetable/batches",
    label: "Batches & Sections",
    pageTitle: "Batches & Sections",
    group: "configuration",
    iconKey: "batches",
  },
  {
    id: "admin.broadcast",
    path: "/admin/broadcast",
    label: "Campus Broadcast",
    pageTitle: "Campus Broadcasts",
    group: "directory",
    iconKey: "broadcast",
  },
  {
    id: "admin.users",
    path: "/admin/users",
    label: "User Whitelist",
    pageTitle: "Authorized Users & Invites",
    group: "directory",
    iconKey: "users",
  },
  {
    id: "admin.resources",
    path: "/admin/resources",
    label: "Academic Resources",
    pageTitle: "Academic Resources",
    group: "directory",
    iconKey: "resources",
  },
  {
    id: "admin.profile",
    path: "/admin/profile",
    label: "My Profile",
    pageTitle: "Administrator Profile",
    group: "directory",
    iconKey: "profile",
  },
] as const;

export const CAPABILITY_GROUP_LABELS: Record<CapabilityGroup, string> = {
  operations: "Operations",
  configuration: "Configuration",
  directory: "Directory & Alerts",
};

export function getCapabilityByPath(path: string): CapabilityDescriptor | undefined {
  return CAPABILITY_REGISTRY.find((cap) => cap.path === path);
}

export function getCapabilityById(id: string): CapabilityDescriptor | undefined {
  return CAPABILITY_REGISTRY.find((cap) => cap.id === id);
}

export function getCapabilitiesByGroup(group: CapabilityGroup): CapabilityDescriptor[] {
  return CAPABILITY_REGISTRY.filter((cap) => cap.group === group);
}
