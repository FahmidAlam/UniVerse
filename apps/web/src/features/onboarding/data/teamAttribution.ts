export type TeamBustVariant = "lead" | "member-a" | "member-b" | "advisor";

export interface TeamMemberAttribution {
  id: string;
  name: string;
  role: string;
  affiliation: string;
  statement: string;
  placeholderNote?: string;
  photoUrl?: string;
  darkPhotoUrl?: string;
  inkPolarity?: "dark-on-light" | "light-on-dark";
  email?: string;
  githubUrl?: string;
  linkedinUrl?: string;
  academicUrl?: string;
  bustVariant: TeamBustVariant;
  isPlaceholder: boolean;
}

/**
 * Verified project team and faculty advisor colophon entries for Leading
 * University, Sylhet (Dept. of CSE). Excludes private Student IDs and personal
 * cell phone numbers from public landing output.
 */
export const TEAM_ATTRIBUTION: readonly TeamMemberAttribution[] = [
  {
    id: "lead-developer",
    name: "Fahmid Alam",
    role: "Project Lead",
    affiliation: "Batch 62 (G) · Dept. of CSE, Leading University",
    statement:
      "Designing the scheduling policy engine and verification flow so every semester routine starts clash-free.",
    photoUrl: "/images/team/fahmid-alam.png",
    darkPhotoUrl: "/images/team/fahmid-alam-dark.png",
    inkPolarity: "dark-on-light",
    email: "fahmid1094@gmail.com",
    bustVariant: "lead",
    isPlaceholder: false,
  },
  {
    id: "team-member-2",
    name: "Swadheen Islam Robi",
    role: "Core Developer",
    affiliation: "Batch 62 (G) · Dept. of CSE, Leading University",
    statement:
      "Connecting course distributions, room pools, and departmental verification gates into one clear workflow.",
    photoUrl: "/images/team/swadheen-islam-robi.png",
    darkPhotoUrl: "/images/team/swadheen-islam-robi-dark.png",
    inkPolarity: "dark-on-light",
    email: "contactwith.swadheen@gmail.com",
    bustVariant: "member-a",
    isPlaceholder: false,
  },
  {
    id: "team-member-3",
    name: "Shahriar Ratul",
    role: "Core Developer",
    affiliation: "Batch 62 (G) · Dept. of CSE, Leading University",
    statement:
      "Delivering verified schedules across admin operations, committee print sheets, and mobile companion apps.",
    photoUrl: "/images/team/shahriar-ratul.png",
    darkPhotoUrl: "/images/team/shahriar-ratul-dark.png",
    inkPolarity: "dark-on-light",
    email: "19.shahriar.ratul@gmail.com",
    bustVariant: "member-b",
    isPlaceholder: false,
  },
  {
    id: "project-advisor",
    name: "Md. Jamaner Rahaman",
    role: "Faculty Advisor",
    affiliation: "Assistant Professor · Dept. of CSE, Leading University",
    statement:
      "Guiding academic policy fidelity, institutional usability, and reliable departmental deployment.",
    photoUrl: "/images/team/md-jamaner-rahaman.png",
    darkPhotoUrl: "/images/team/md-jamaner-rahaman-dark.png",
    inkPolarity: "dark-on-light",
    email: "jamaner_cse@lus.ac.bd",
    bustVariant: "advisor",
    isPlaceholder: false,
  },
] as const;
