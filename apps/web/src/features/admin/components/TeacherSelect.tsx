import { isToBeAppointed, TO_BE_APPOINTED_LABEL } from "@/core/utils/teacherPlaceholders";
import type { TimetableFacultyRecord } from "@/features/admin/services/facultyService";

/** The choice that gives a class to the next N number instead of a person (FAC-11). */
export const NEW_TEACHER = "__new_teacher__";

export function teacherLabel(f: Pick<TimetableFacultyRecord, "acronym" | "full_name">): string {
  if (isToBeAppointed(f.acronym)) return `${f.acronym} · ${TO_BE_APPOINTED_LABEL}`;
  return f.full_name && f.full_name !== f.acronym ? `${f.acronym} · ${f.full_name}` : f.acronym;
}

/** "No teacher yet", every active teacher, the N numbers in use, and the next one. */
export function TeacherSelect({
  id,
  label,
  value,
  teachers,
  placeholders,
  allowNew = true,
  className,
  onChange,
}: {
  id?: string;
  /** Needed when no visible label points at `id`. */
  label?: string;
  value: string;
  /** Active people. */
  teachers: readonly TimetableFacultyRecord[];
  /** The N numbers already in use. */
  placeholders: readonly string[];
  /** Off where only existing numbers may be chosen. */
  allowNew?: boolean;
  className: string;
  /** Gives `NEW_TEACHER` for a teacher not appointed yet. */
  onChange: (teacher: string) => void;
}) {
  const listed =
    !value || placeholders.includes(value) || teachers.some((f) => f.acronym === value);
  return (
    <select
      id={id}
      aria-label={label}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className={className}
    >
      <option value="">No teacher yet</option>
      {/* Two teachers together, or one who is inactive: still shown as it is saved. */}
      {!listed && <option value={value}>{value}</option>}
      {(allowNew || placeholders.length > 0) && (
      <optgroup label="Not appointed yet">
        {placeholders.map((code) => (
          <option key={code} value={code}>
            {`${code} · ${TO_BE_APPOINTED_LABEL}`}
          </option>
        ))}
        {allowNew && <option value={NEW_TEACHER}>New teacher (not appointed yet)</option>}
      </optgroup>
      )}
      <optgroup label="Faculty">
        {teachers.map((f) => (
          <option key={f.acronym} value={f.acronym}>
            {teacherLabel(f)}
          </option>
        ))}
      </optgroup>
    </select>
  );
}
