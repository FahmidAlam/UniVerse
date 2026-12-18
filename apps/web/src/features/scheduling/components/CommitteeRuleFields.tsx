import { ArrowRight } from "@phosphor-icons/react";
import { useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { ChoiceGroup } from "@/components/ui/ChoiceGroup";
import { RuleBadge } from "@/components/ui/RuleBadge";
import { Switch } from "@/components/ui/Switch";
import {
  COMMITTEE_RULE_DEFAULTS,
  DEFAULT_ADJUNCT_DAY_LIMITS,
  FRIDAY_LIMIT,
  type AdjunctDayLimits,
  type CalendarDayTarget,
} from "@/features/scheduling/services/committeeRulePolicy";
import type { PolicySnapshotPayload } from "@/features/scheduling/services/policySnapshotService";

export interface RuleFieldsProps {
  policy: PolicySnapshotPayload;
  onChange: (patch: Partial<PolicySnapshotPayload>) => void;
}

const INPUT =
  "font-mono-tabular h-[36px] rounded-[var(--r-control)] border border-[var(--border-control)] bg-[var(--bg-elevated)] px-3 text-[13px] text-[var(--ink-primary)] focus:border-[var(--accent-brand)]";

function Title({
  children,
  rule,
  htmlFor,
}: {
  children: ReactNode;
  rule?: string;
  htmlFor?: string;
}) {
  const Tag = htmlFor ? "label" : "span";
  return (
    <div className="flex flex-wrap items-center gap-2 text-[12.5px] font-semibold text-[var(--ink-primary)]">
      <Tag htmlFor={htmlFor}>{children}</Tag>
      {rule && <RuleBadge rule={rule} />}
    </div>
  );
}

function Hint({ children }: { children: ReactNode }) {
  return (
    <p className="text-[11.5px] leading-[1.4] text-[var(--ink-muted)]">{children}</p>
  );
}

function ToggleRow({
  id,
  title,
  rule,
  hint,
  checked,
  onChange,
  children,
}: {
  id: string;
  title: string;
  rule: string;
  hint: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  children?: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-3 border-t border-[var(--border-subtle)] pt-4">
      <div className="flex items-start justify-between gap-4">
        <div className="space-y-0.5">
          <Title rule={rule} htmlFor={id}>
            {title}
          </Title>
          <Hint>{hint}</Hint>
        </div>
        <Switch id={id} data-testid={id} checked={checked} onCheckedChange={onChange} />
      </div>
      {checked && children}
    </div>
  );
}

/** A whole number that stays inside its bounds. */
function WholeNumber({
  id,
  label,
  value,
  min,
  max,
  onChange,
  unit,
}: {
  id: string;
  label: string;
  value: number;
  min: number;
  max: number;
  onChange: (value: number) => void;
  unit?: string;
}) {
  return (
    <span className="inline-flex items-center gap-2 text-[12px] text-[var(--ink-secondary)]">
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        type="number"
        min={min}
        max={max}
        value={value}
        onChange={(e) => {
          const n = Math.trunc(Number(e.target.value));
          if (e.target.value !== "" && Number.isFinite(n)) {
            onChange(Math.min(max, Math.max(min, n)));
          }
        }}
        className={`${INPUT} w-16 px-2`}
      />
      {unit && <span className="text-[var(--ink-muted)]">{unit}</span>}
    </span>
  );
}

// ── Calendar ────────────────────────────────────────────────────────────────

export function CalendarRuleFields({
  policy,
  onChange,
  onlineAllowed,
  jummah,
}: RuleFieldsProps & {
  /** From Timetable Settings, the one place that switches online classes. */
  onlineAllowed: boolean | undefined;
  /** The saved Jummah slot and how many slots lie on each side of it. */
  jummah?: { slot: number; before: number; after: number };
}) {
  const saved = policy.online_first_prefixes.join(", ");
  const [prefixes, setPrefixes] = useState(saved);
  const [shown, setShown] = useState(saved);
  if (shown !== saved) {
    setShown(saved);
    setPrefixes(saved);
  }
  const commit = () =>
    onChange({
      online_first_prefixes: Array.from(
        new Set(
          prefixes
            .split(/[\s,]+/)
            .map((p) => p.toUpperCase())
            .filter(Boolean),
        ),
      ),
    });

  return (
    <>
      <div
        data-testid="policy-online-state"
        className="flex flex-wrap items-start justify-between gap-3 border-t border-[var(--border-subtle)] pt-4"
      >
        <div className="space-y-0.5">
          <Title rule="CAL-05">
            Online classes are {onlineAllowed === undefined ? "…" : onlineAllowed ? "on" : "off"}
          </Title>
          <Hint>
            {onlineAllowed
              ? "Only theory classes that cannot fit in any room go online. Labs never do."
              : "Every class gets a room. Spare computer labs are used before anything else."}
          </Hint>
        </div>
        <Link
          to="/admin/timetable/settings"
          className="inline-flex shrink-0 items-center gap-1 text-[12px] font-semibold text-[var(--accent-brand)] no-underline hover:underline"
        >
          <span>Change in Settings</span>
          <ArrowRight size={12} aria-hidden="true" />
        </Link>
      </div>
      {onlineAllowed && (
        <div className="flex flex-col gap-1.5">
          <Title htmlFor="policy-online-first">Goes online first</Title>
          <input
            id="policy-online-first"
            value={prefixes}
            onChange={(e) => setPrefixes(e.target.value)}
            onBlur={commit}
            onKeyDown={(e) => {
              if (e.key === "Enter") commit();
            }}
            placeholder="GED"
            className={`${INPUT} w-full max-w-[320px] uppercase`}
          />
          <Hint>Course code prefixes, separated by commas.</Hint>
        </div>
      )}
      <ToggleRow
        id="policy-friday-layout"
        title="Friday layout"
        rule="CAL-07"
        hint={`A section's Friday classes are all before Jummah or all after it, never on both sides.${
          jummah
            ? ` Jummah is slot ${jummah.slot}: ${jummah.before} ${jummah.before === 1 ? "slot" : "slots"} before it and ${jummah.after} after.`
            : ""
        }`}
        checked={policy.friday_layout}
        onChange={(friday_layout) => onChange({ friday_layout })}
      />
      <div className="flex flex-col gap-2 border-t border-[var(--border-subtle)] pt-4">
        <Title rule="CAL-07">Classes of a section on Friday</Title>
        <div className="flex flex-wrap gap-x-5 gap-y-2">
          <WholeNumber
            id="policy-friday-preferred"
            label="Try to keep at most"
            value={policy.friday_preferred_max_classes}
            min={2}
            max={FRIDAY_LIMIT}
            onChange={(n) =>
              onChange({
                friday_preferred_max_classes: n,
                friday_max_classes: Math.max(n, policy.friday_max_classes),
              })
            }
          />
          <WholeNumber
            id="policy-friday-max"
            label="Never more than"
            value={policy.friday_max_classes}
            min={2}
            max={FRIDAY_LIMIT}
            onChange={(n) =>
              onChange({
                friday_max_classes: n,
                friday_preferred_max_classes: Math.min(
                  n,
                  policy.friday_preferred_max_classes,
                ),
              })
            }
          />
        </div>
        <Hint>
          {FRIDAY_LIMIT} is the highest number the committee allows. A side of Jummah
          with fewer slots holds fewer classes.
        </Hint>
      </div>
    </>
  );
}

// ── Batches and sections ────────────────────────────────────────────────────

const CALENDARS = [
  { key: "bi_semester", label: "Bi-semester" },
  { key: "trimester", label: "Tri-semester" },
] as const;

export function SectionRuleFields({ policy, onChange }: RuleFieldsProps) {
  const targets = policy.section_day_targets;
  const setTarget = (
    key: (typeof CALENDARS)[number]["key"],
    next: CalendarDayTarget | undefined,
  ) => {
    const { [key]: _old, ...rest } = targets;
    onChange({ section_day_targets: next ? { ...rest, [key]: next } : rest });
  };
  return (
    <>
      <div className="flex flex-col gap-2.5 border-t border-[var(--border-subtle)] pt-4">
        <div className="space-y-0.5">
          <Title rule="SEC-07">Class days a week</Title>
          <Hint>
            The target is tried first. The maximum is never passed. Each batch is
            marked bi- or tri-semester on the Batches page.
          </Hint>
        </div>
        {CALENDARS.map(({ key, label }) => {
          const value = targets[key];
          return (
            <div key={key} className="flex flex-wrap items-center gap-x-5 gap-y-2">
              <label
                htmlFor={`policy-days-${key}`}
                className="inline-flex w-[150px] items-center gap-2.5 text-[12.5px] text-[var(--ink-primary)]"
              >
                <Switch
                  id={`policy-days-${key}`}
                  checked={Boolean(value)}
                  onCheckedChange={(on) =>
                    setTarget(
                      key,
                      on
                        ? { ...COMMITTEE_RULE_DEFAULTS.section_day_targets[key]! }
                        : undefined,
                    )
                  }
                />
                {label}
              </label>
              {value ? (
                <>
                  <WholeNumber
                    id={`policy-days-${key}-target`}
                    label="Target"
                    value={value.target_days}
                    min={1}
                    max={7}
                    onChange={(n) =>
                      setTarget(key, {
                        target_days: n,
                        max_days: Math.max(n, value.max_days),
                      })
                    }
                  />
                  <WholeNumber
                    id={`policy-days-${key}-max`}
                    label="Maximum"
                    value={value.max_days}
                    min={1}
                    max={7}
                    onChange={(n) =>
                      setTarget(key, {
                        target_days: Math.min(n, value.target_days),
                        max_days: n,
                      })
                    }
                  />
                </>
              ) : (
                <span className="text-[12px] text-[var(--ink-muted)]">No limit</span>
              )}
            </div>
          );
        })}
      </div>
      <ToggleRow
        id="policy-never-single"
        title="Never only 1 class on a day"
        rule="SEC-04"
        hint="Applies to every section. Retake sections with a single course follow their own pattern."
        checked={policy.never_single_class_day}
        onChange={(never_single_class_day) => onChange({ never_single_class_day })}
      />
      <div
        data-testid="policy-two-class-days"
        className="space-y-0.5 border-t border-[var(--border-subtle)] pt-4"
      >
        <Title rule="SEC-09">Two-class days never use only the last two slots</Title>
        <Hint>
          Always on, for every section. With 7 slots, 6 and 7 is not allowed; 5 and 7
          is. Fridays follow the Friday layout instead.
        </Hint>
      </div>
    </>
  );
}

// ── Teachers ────────────────────────────────────────────────────────────────

const LIMIT_FIELDS = [
  ["two_courses", "2 assignments"],
  ["three_courses", "3 assignments"],
  ["four_courses", "4 assignments"],
  ["five_plus_courses", "5 or more"],
] as const;

export function FacultyRuleFields({ policy, onChange }: RuleFieldsProps) {
  const limits = policy.adjunct_day_limits;
  const setLimits = (patch: Partial<AdjunctDayLimits>) =>
    onChange({
      adjunct_day_limits: { ...(limits ?? DEFAULT_ADJUNCT_DAY_LIMITS), ...patch },
    });
  return (
    <>
      <ToggleRow
        id="policy-min-days-off"
        title="Days off for every teacher"
        rule="FAC-09"
        hint="Full-time, contractual and adjunct alike, whether or not they chose their days."
        checked={policy.faculty_min_days_off !== null}
        onChange={(on) => onChange({ faculty_min_days_off: on ? 2 : null })}
      >
        <WholeNumber
          id="policy-min-days-off-value"
          label="At least"
          unit="days a week"
          value={policy.faculty_min_days_off ?? 2}
          min={1}
          max={4}
          onChange={(faculty_min_days_off) => onChange({ faculty_min_days_off })}
        />
      </ToggleRow>
      <ToggleRow
        id="policy-days-off-in-a-row"
        title="Two days off in a row for full-time and contractual teachers"
        rule="FAC-13"
        hint="Always kept. Days chosen on the Faculty page are used; for everyone else the solver picks the pair that suits the routine best. Saturday and Sunday count as next to each other."
        checked={policy.faculty_consecutive_off_days}
        onChange={(faculty_consecutive_off_days) => onChange({ faculty_consecutive_off_days })}
      />
      <ToggleRow
        id="policy-light-load"
        title="Extra day off for a light load"
        rule="FAC-09"
        hint="For full-time and contractual teachers, when it fits."
        checked={policy.light_load_extra_day_off}
        onChange={(light_load_extra_day_off) => onChange({ light_load_extra_day_off })}
      >
        <WholeNumber
          id="policy-light-load-value"
          label="Up to"
          unit="classes a week counts as light"
          value={policy.light_load_max_classes}
          min={0}
          max={40}
          onChange={(light_load_max_classes) => onChange({ light_load_max_classes })}
        />
      </ToggleRow>

      <ToggleRow
        id="policy-adjunct-limits"
        title="Most teaching days for adjuncts"
        rule="FAC-03"
        hint="Set by how many section assignments they have. The same course in two sections is 2; a joint class such as B+C is 1."
        checked={limits !== null}
        onChange={(on) =>
          onChange({ adjunct_day_limits: on ? { ...DEFAULT_ADJUNCT_DAY_LIMITS } : null })
        }
      >
        {limits && (
          <div className="flex flex-col gap-3">
            <div className="flex flex-wrap gap-x-5 gap-y-2">
              {LIMIT_FIELDS.map(([key, label]) => (
                <WholeNumber
                  key={key}
                  id={`policy-adjunct-${key}`}
                  label={label}
                  unit="days"
                  value={limits[key]}
                  min={1}
                  max={7}
                  onChange={(n) => setLimits({ [key]: n })}
                />
              ))}
            </div>
            <div className="flex flex-wrap gap-x-6 gap-y-3">
              <div className="flex flex-col gap-1.5">
                <Title>If it cannot be kept</Title>
                <ChoiceGroup
                  ariaLabel="When an adjunct limit cannot be kept"
                  value={limits.mode}
                  choices={[
                    { value: "hard", label: "Stop and Explain" },
                    { value: "preferred", label: "Allow More Days" },
                  ]}
                  onChange={(mode) => setLimits({ mode })}
                />
              </div>
            </div>
          </div>
        )}
      </ToggleRow>

      <ToggleRow
        id="policy-adjunct-pair"
        title="Adjunct with 2 classes a week teaches them back to back"
        rule="FAC-10"
        hint="Both classes are on one day, on the same side of the break."
        checked={policy.adjunct_two_classes_consecutive}
        onChange={(adjunct_two_classes_consecutive) =>
          onChange({ adjunct_two_classes_consecutive })
        }
      />
      <ToggleRow
        id="policy-adjunct-gap"
        title="Empty slots between an adjunct's classes"
        rule="FAC-10"
        hint="For days with more than 2 classes."
        checked={policy.adjunct_max_gap !== null}
        onChange={(on) =>
          onChange({ adjunct_max_gap: on ? COMMITTEE_RULE_DEFAULTS.adjunct_max_gap : null })
        }
      >
        <div className="flex flex-wrap gap-x-5 gap-y-2">
          <WholeNumber
            id="policy-adjunct-gap-preferred"
            label="Try to keep at most"
            value={policy.adjunct_preferred_gap}
            min={0}
            max={6}
            onChange={(n) =>
              onChange({
                adjunct_preferred_gap: n,
                adjunct_max_gap: Math.max(n, policy.adjunct_max_gap ?? 0),
              })
            }
          />
          <WholeNumber
            id="policy-adjunct-gap-max"
            label="Never more than"
            value={policy.adjunct_max_gap ?? 2}
            min={0}
            max={6}
            onChange={(n) =>
              onChange({
                adjunct_max_gap: n,
                adjunct_preferred_gap: Math.min(n, policy.adjunct_preferred_gap),
              })
            }
          />
        </div>
      </ToggleRow>

      <ToggleRow
        id="policy-adjunct-off-days"
        title="Prefer consecutive off days for adjunct faculty"
        rule="FAC-12"
        hint="Tries to put an adjunct's days off next to each other. Never blocks a routine."
        checked={policy.adjunct_prefer_consecutive_off_days}
        onChange={(adjunct_prefer_consecutive_off_days) =>
          onChange({ adjunct_prefer_consecutive_off_days })
        }
      />

      <div className="flex flex-col gap-2 border-t border-[var(--border-subtle)] pt-4">
        <Title rule="FAC-05">Preferred slots come first</Title>
        <Hint>
          Always on. A teacher is placed in their preferred slots. Other slots are used
          only for classes that cannot fit there, and never for a guest teacher or
          anyone set to &ldquo;Only these slots&rdquo; on the Faculty page.
        </Hint>
      </div>

      <div className="flex flex-col gap-2 border-t border-[var(--border-subtle)] pt-4">
        <Title rule="FAC-07">Classes a day for a teacher</Title>
        <div className="flex flex-wrap gap-x-5 gap-y-2">
          <WholeNumber
            id="policy-daily-min"
            label="At least"
            value={policy.faculty_min_classes_per_day}
            min={1}
            max={3}
            onChange={(faculty_min_classes_per_day) =>
              onChange({ faculty_min_classes_per_day })
            }
          />
          <WholeNumber
            id="policy-daily-target"
            label="Try to keep at most"
            value={policy.faculty_target_max_classes_per_day}
            min={policy.faculty_min_classes_per_day}
            max={8}
            onChange={(n) =>
              onChange({
                faculty_target_max_classes_per_day: n,
                max_faculty_classes_per_day: Math.max(n, policy.max_faculty_classes_per_day),
              })
            }
          />
          <WholeNumber
            id="policy-daily-max"
            label="Never more than"
            value={policy.max_faculty_classes_per_day}
            min={policy.faculty_min_classes_per_day}
            max={8}
            onChange={(n) =>
              onChange({
                max_faculty_classes_per_day: n,
                faculty_target_max_classes_per_day: Math.min(
                  n,
                  policy.faculty_target_max_classes_per_day,
                ),
              })
            }
          />
        </div>
        <Hint>
          A teacher never comes in for fewer classes than the minimum. A day without
          classes is fine.
        </Hint>
      </div>
      <ToggleRow
        id="policy-count-booked"
        title="Count booked slots in faculty daily workload balancing"
        rule="FAC-07"
        hint="When on, booked slots count toward a teacher's daily minimum and maximum. Classes are never placed in booked slots either way."
        checked={policy.count_booked_in_daily_load}
        onChange={(count_booked_in_daily_load) => onChange({ count_booked_in_daily_load })}
      />
    </>
  );
}

// ── Courses ─────────────────────────────────────────────────────────────────

export function CourseRuleFields({ policy, onChange }: RuleFieldsProps) {
  return (
    <>
      <ToggleRow
        id="policy-double-theory-lab"
        title="Lab of a double-class theory"
        rule="CRS-07"
        hint="For a theory taught as 2 slots together: one lab class right beside it, the other on another day. A course can choose differently on the Courses page."
        checked={policy.double_theory_lab_layout !== "off"}
        onChange={(on) =>
          onChange({ double_theory_lab_layout: on ? "one_beside_one_other_day" : "off" })
        }
      />
      <ToggleRow
        id="policy-two-credit-lab"
        title="2-credit lab with 3 classes a week"
        rule="CRS-01"
        hint="2 classes back to back in the same lab, and 1 on another day."
        checked={policy.two_credit_lab_pair_required}
        onChange={(two_credit_lab_pair_required) =>
          onChange({ two_credit_lab_pair_required })
        }
      />
    </>
  );
}
