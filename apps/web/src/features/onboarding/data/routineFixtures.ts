export type ScheduleCategory = "theory" | "lab" | "joint" | "block";
export type SandboxLens = "section" | "faculty" | "room";

export interface PeriodDef {
  idx: number;
  code: string;
  time: string;
}

export interface SandboxSlot {
  id: string;
  day: string;
  period: number;
  code: string;
  courseTitle: string;
  actorOrGroup: string;
  instructor: string;
  cohort: string;
  room: string;
  category: ScheduleCategory;
  ruleStatus: string;
  overrideNote?: string;
}

export interface SandboxConfig {
  jummah: boolean;
  r7Enforced: boolean;
  slots: 6 | 7;
  lens: SandboxLens;
}

export const INITIAL_SPECIMEN_CONFIG: SandboxConfig = {
  jummah: true,
  r7Enforced: true,
  slots: 6,
  lens: "section",
};

export const PERIODS_ALL: readonly PeriodDef[] = [
  { idx: 1, code: "P1", time: "08:50" },
  { idx: 2, code: "P2", time: "10:05" },
  { idx: 3, code: "P3", time: "11:20" },
  { idx: 4, code: "P4", time: "13:10" },
  { idx: 5, code: "P5", time: "14:25" },
  { idx: 6, code: "P6", time: "15:50" },
  { idx: 7, code: "P7", time: "17:10" },
] as const;

export const SANDBOX_DAYS = ["Sun", "Mon", "Tue", "Thu", "Fri"] as const;

export function buildSandboxSlots(cfg: SandboxConfig): SandboxSlot[] {
  const { jummah, r7Enforced, slots, lens } = cfg;

  if (lens === "section") {
    const items: SandboxSlot[] = [
      {
        id: "cse-3101-sun",
        day: "Sun",
        period: 1,
        code: "CSE-3101",
        courseTitle: "Database Management Systems",
        actorOrGroup: "EBH",
        instructor: "EBH",
        cohort: "Batch 58 B+C",
        room: "RAB-302",
        category: "joint",
        ruleStatus: "Joint B+C Cohort · Off-Day Respected",
        overrideNote:
          "Joint B+C theory offering shared across Sections 58 B and 58 C.",
      },
      {
        id: "cse-3102-sun",
        day: "Sun",
        period: 2,
        code: "CSE-3102",
        courseTitle: "Database Systems Lab",
        actorOrGroup: "MSA",
        instructor: "MSA",
        cohort: "Batch 58 B+C",
        room: "ACL-1",
        category: "lab",
        ruleStatus: "Lab Pool Matched · Split Section Pair",
        overrideNote:
          "58 B+C lab split exception: Batch 58 B+C paired in ACL-1 consecutive block.",
      },
      {
        id: "cse-3105-mon",
        day: "Mon",
        period: 1,
        code: "CSE-3105",
        courseTitle: "Computer Networks",
        actorOrGroup: "KJH",
        instructor: "KJH",
        cohort: "Batch 58 B",
        room: "RAB-304",
        category: "theory",
        ruleStatus: "Standard Theory Slot · Zero Clash",
      },
      {
        id: "cse-3101-ebh-shift",
        day: r7Enforced ? "Mon" : "Thu",
        period: 2,
        code: "CSE-3101",
        courseTitle: "Database Management Systems",
        actorOrGroup: r7Enforced ? "EBH" : "EBH (Off-Day Clash)",
        instructor: "EBH",
        cohort: "Batch 58 B+C",
        room: "RAB-302",
        category: r7Enforced ? "joint" : "block",
        ruleStatus: r7Enforced
          ? "Off-Day Enforced · Placed on Monday (EBH Thu–Fri Off)"
          : "Violation · Scheduled on EBH Permanent Off-Day",
        overrideNote: r7Enforced
          ? "Moved from Thu into Monday slot to satisfy EBH Thu–Fri off-day policy."
          : "Conflict flagged: permanent faculty off-day enforcement is disabled.",
      },
      {
        id: "cse-3201-tue",
        day: "Tue",
        period: 2,
        code: "CSE-3201",
        courseTitle: "Software Engineering",
        actorOrGroup: "SPJ",
        instructor: "SPJ",
        cohort: "Batch 58 B+C",
        room: "RKB-401",
        category: "joint",
        ruleStatus: "Joint B+C Offering · RKB Gallery",
      },
      {
        id: "cse-3106-tue",
        day: "Tue",
        period: 3,
        code: "CSE-3106",
        courseTitle: "Computer Networks Lab",
        actorOrGroup: "SAB",
        instructor: "SAB",
        cohort: "Batch 58 B",
        room: "ACL-2",
        category: "lab",
        ruleStatus: "Lab Pool Matched · ACL-2",
      },
      {
        id: "eee-2101-thu",
        day: "Thu",
        period: 4,
        code: "EEE-2101",
        courseTitle: "Digital Electronics Lab",
        actorOrGroup: "MRI",
        instructor: "MRI",
        cohort: "Batch 58 B",
        room: "ECL-1",
        category: "lab",
        ruleStatus: "Hardware Lab Pool · ECL-1",
      },
      {
        id: "cse-3202-fri-shift",
        day: "Fri",
        period: jummah ? (slots === 7 ? 7 : 5) : 4,
        code: "CSE-3202",
        courseTitle: "Software Engineering Lab",
        actorOrGroup: "MSA",
        instructor: "MSA",
        cohort: "Batch 58 B",
        room: "ACL-1",
        category: jummah ? "lab" : "block",
        ruleStatus: jummah
          ? "Jummah Lock Held · Shifted Clear of Fri P4"
          : "Prayer Window Conflict · Overlaps Fri P4 Jummah",
      },
      {
        id: "cse-3105-fri",
        day: "Fri",
        period: 2,
        code: "CSE-3105",
        courseTitle: "Computer Networks",
        actorOrGroup: "KJH",
        instructor: "KJH",
        cohort: "Batch 58 B",
        room: "RAB-304",
        category: "theory",
        ruleStatus: "Standard Theory Slot · Zero Clash",
      },
    ];

    if (jummah) {
      items.push({
        id: "jummah-lock",
        day: "Fri",
        period: 4,
        code: "JUMMAH",
        courseTitle: "Friday Jummah Prayer Window",
        actorOrGroup: "Prayer Block",
        instructor: "Campus-Wide",
        cohort: "All Sections",
        room: "Campus",
        category: "block",
        ruleStatus: "Hard Lock · Zero Classes Permitted in Fri P4",
      });
    }
    if (slots === 7) {
      items.push({
        id: "cse-3201-p7",
        day: "Mon",
        period: 7,
        code: "CSE-3201",
        courseTitle: "Software Engineering",
        actorOrGroup: "SPJ",
        instructor: "SPJ",
        cohort: "Batch 58 B+C",
        room: "RAB-304",
        category: "theory",
        ruleStatus: "7-Slot Extended Period (17:10)",
      });
    }
    return items;
  }

  if (lens === "faculty") {
    const items: SandboxSlot[] = [
      {
        id: "cse-3101-sun",
        day: "Sun",
        period: 1,
        code: "CSE-3101",
        courseTitle: "Database Management Systems",
        actorOrGroup: "58 B+C",
        instructor: "EBH",
        cohort: "Batch 58 B+C",
        room: "RAB-302",
        category: "joint",
        ruleStatus: "Joint B+C Cohort · Single Lecture Session",
        overrideNote:
          "Joint 58 B+C cohort assigned to single lecture session.",
      },
      {
        id: "cse-4101-sun",
        day: "Sun",
        period: 3,
        code: "CSE-4101",
        courseTitle: "Artificial Intelligence",
        actorOrGroup: "56 A",
        instructor: "EBH",
        cohort: "Batch 56 A",
        room: "RAB-306",
        category: "theory",
        ruleStatus: "Senior Theory Load · Zero Clash",
      },
      {
        id: "cse-3101-ebh-shift",
        day: r7Enforced ? "Mon" : "Thu",
        period: 2,
        code: "CSE-3101",
        courseTitle: "Database Management Systems",
        actorOrGroup: r7Enforced ? "58 B+C" : "Off-Day Violation",
        instructor: "EBH",
        cohort: "Batch 58 B+C",
        room: "RAB-302",
        category: r7Enforced ? "joint" : "block",
        ruleStatus: r7Enforced
          ? "Off-Day Enforced · Placed on Monday"
          : "Violation · Thu Off-Day Broken",
      },
      {
        id: "cse-4101-tue",
        day: "Tue",
        period: 1,
        code: "CSE-4101",
        courseTitle: "Artificial Intelligence",
        actorOrGroup: "56 A",
        instructor: "EBH",
        cohort: "Batch 56 A",
        room: "RAB-306",
        category: "theory",
        ruleStatus: "Senior Theory Load · Zero Clash",
      },
      {
        id: "cse-4102-tue",
        day: "Tue",
        period: 4,
        code: "CSE-4102",
        courseTitle: "Artificial Intelligence Lab",
        actorOrGroup: "56 A",
        instructor: "EBH",
        cohort: "Batch 56 A",
        room: "ACL-3",
        category: "lab",
        ruleStatus: "Lab Pool Matched · ACL-3",
      },
    ];
    if (r7Enforced) {
      items.push({
        id: "ebh-r7-thu",
        day: "Thu",
        period: 1,
        code: "OFF-DAY",
        courseTitle: "Permanent Faculty Off-Day",
        actorOrGroup: "EBH Bound",
        instructor: "EBH",
        cohort: "Off-Day Policy",
        room: "Held",
        category: "block",
        ruleStatus: "Off-Day Lock · Thursday Reserved Off-Day",
      });
    }
    if (jummah) {
      items.push({
        id: "jummah-lock",
        day: "Fri",
        period: 4,
        code: "JUMMAH",
        courseTitle: "Friday Jummah Prayer Window",
        actorOrGroup: "Prayer Block",
        instructor: "Campus-Wide",
        cohort: "All Sections",
        room: "Campus",
        category: "block",
        ruleStatus: "Hard Lock · Zero Classes Permitted in Fri P4",
      });
    }
    if (slots === 7) {
      items.push({
        id: "cse-4101-p7",
        day: "Tue",
        period: 7,
        code: "CSE-4101",
        courseTitle: "Artificial Intelligence (Makeup)",
        actorOrGroup: "Makeup 56 A",
        instructor: "EBH",
        cohort: "Batch 56 A",
        room: "RAB-306",
        category: "theory",
        ruleStatus: "7-Slot Extended Period (17:10)",
      });
    }
    return items;
  }

  // Room lens: Lab ACL-1
  const items: SandboxSlot[] = [
    {
      id: "cse-3102-sun",
      day: "Sun",
      period: 2,
      code: "CSE-3102",
      courseTitle: "Database Systems Lab",
      actorOrGroup: "58 B · MSA",
      instructor: "MSA",
      cohort: "Batch 58 B",
      room: "ACL-1",
      category: "lab",
      ruleStatus: "ACL-1 Lab Pool · Consecutive Pair",
      overrideNote: "Batch 58 B+C lab sequence pinned to ACL-1 workstations.",
    },
    {
      id: "cse-3102-c-sun",
      day: "Sun",
      period: 3,
      code: "CSE-3102",
      courseTitle: "Database Systems Lab",
      actorOrGroup: "58 C · MSA",
      instructor: "MSA",
      cohort: "Batch 58 C",
      room: "ACL-1",
      category: "lab",
      ruleStatus: "ACL-1 Lab Pool · Consecutive Pair",
    },
    {
      id: "cse-2204-mon",
      day: "Mon",
      period: 4,
      code: "CSE-2204",
      courseTitle: "Data Structures Lab",
      actorOrGroup: "59 A · SAB",
      instructor: "SAB",
      cohort: "Batch 59 A",
      room: "ACL-1",
      category: "lab",
      ruleStatus: "ACL-1 Lab Pool · Zero Clash",
    },
    {
      id: "cse-1202-tue",
      day: "Tue",
      period: 2,
      code: "CSE-1202",
      courseTitle: "Structured Programming Lab",
      actorOrGroup: "61 B · AFZ",
      instructor: "AFZ",
      cohort: "Batch 61 B",
      room: "ACL-1",
      category: "lab",
      ruleStatus: "ACL-1 Lab Pool · Zero Clash",
    },
    {
      id: "cse-2204-thu",
      day: "Thu",
      period: 2,
      code: "CSE-2204",
      courseTitle: "Data Structures Lab",
      actorOrGroup: "59 B · SAB",
      instructor: "SAB",
      cohort: "Batch 59 B",
      room: "ACL-1",
      category: "lab",
      ruleStatus: "ACL-1 Lab Pool · Zero Clash",
    },
    {
      id: "cse-3202-fri-shift",
      day: "Fri",
      period: jummah ? (slots === 7 ? 7 : 5) : 4,
      code: "CSE-3202",
      courseTitle: "Software Engineering Lab",
      actorOrGroup: "58 C · MSA",
      instructor: "MSA",
      cohort: "Batch 58 C",
      room: "ACL-1",
      category: jummah ? "lab" : "block",
      ruleStatus: jummah
        ? "Jummah Lock Held · Shifted Clear of Fri P4"
        : "Prayer Window Conflict · Overlaps Fri P4 Jummah",
    },
  ];
  if (jummah) {
    items.push({
      id: "jummah-lock",
      day: "Fri",
      period: 4,
      code: "JUMMAH",
      courseTitle: "Friday Jummah Prayer Window",
      actorOrGroup: "Prayer Block",
      instructor: "Campus-Wide",
      cohort: "All Sections",
      room: "Campus",
      category: "block",
      ruleStatus: "Hard Lock · Zero Classes Permitted in Fri P4",
    });
  }
  return items;
}
