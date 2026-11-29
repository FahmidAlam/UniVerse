import {
  ArrowsCounterClockwise,
  CheckCircle,
  Cube,
  Info,
  ListBullets,
  Lock,
  Square,
  Table,
  WarningCircle,
  X,
} from "@phosphor-icons/react";
import {
  motion,
  useMotionValue,
  useReducedMotion,
  useSpring,
} from "motion/react";
import { useEffect, useMemo, useRef, useState, type PointerEvent } from "react";
import { Badge } from "@/components/ui/Badge";
import { Switch } from "@/components/ui/Switch";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/Tooltip";
import {
  buildSandboxSlots,
  PERIODS_ALL,
  SANDBOX_DAYS,
  type SandboxLens,
  type SandboxSlot,
  type ScheduleCategory,
} from "@/features/onboarding/data/routineFixtures";
import {
  getInitialSpecimenViewMode,
  useSpecimenStore,
  type SpecimenViewMode,
} from "@/features/onboarding/store/specimenStore";
import { cn } from "@/lib/utils";
import { celebrateMilestone } from "@/shared/lib/celebrateMilestone";
import { TOUCH_TAP_CLASS } from "@/shared/lib/touch";
import { SPRING_LAYOUT } from "@/shared/motion/tokens";

const LENS_OPTIONS: readonly { value: SandboxLens; label: string }[] = [
  { value: "section", label: "Section" },
  { value: "faculty", label: "Faculty" },
  { value: "room", label: "Room" },
];

const VIEW_OPTIONS: readonly {
  value: SpecimenViewMode;
  label: string;
  Icon: typeof Table;
}[] = [
  { value: "matrix", label: "Matrix", Icon: Table },
  { value: "list", label: "List", Icon: ListBullets },
];

function categoryClass(category: ScheduleCategory): string {
  switch (category) {
    case "theory":
      return "slot-theory";
    case "lab":
      return "slot-lab";
    case "joint":
      return "slot-joint";
    case "block":
      return "slot-conflict";
  }
}

function useDesktopStageCapable(): boolean {
  const [capable, setCapable] = useState<boolean>(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
      return false;
    }
    return window.matchMedia("(min-width: 1024px)").matches;
  });

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
      return;
    }
    const mq = window.matchMedia("(min-width: 1024px)");
    const update = () => setCapable(mq.matches);
    update();
    mq.addEventListener?.("change", update);
    return () => mq.removeEventListener?.("change", update);
  }, []);

  return capable;
}

/**
 * Interactive Act II Live Routine Specimen.
 * Features scoped desktop 3D-to-flat stage (`<= ±5.5°`, auto-flattens to 0° on
 * interaction/focus), spring-choreographed `motion/react` `layout` cell glides,
 * click-to-inspect instructor crosshair + Provenance Bar, and reduced-motion-safe
 * milestone win confetti (at most once per session).
 */
export function AcademicLedgerPreview({ compact = false }: { compact?: boolean }) {
  const {
    config,
    viewMode,
    toggleJummah,
    toggleR7,
    setSlots,
    setLens,
    setViewMode,
    resetSpecimen,
  } = useSpecimenStore();

  const prefersReducedMotion = useReducedMotion() ?? false;
  const isDesktop = useDesktopStageCapable();

  const [stageMode, setStageMode] = useState<"3d" | "flat">("3d");
  const [hasInteracted, setHasInteracted] = useState(false);
  const [inspectedSlotId, setInspectedSlotId] = useState<string | null>(null);
  const [celebratedBadge, setCelebratedBadge] = useState(false);

  const wasConflictedRef = useRef(false);
  const hasCelebratedRef = useRef(false);

  // Spring-damped 3D perspective stage (strictly capped at ±5.5°)
  const targetTiltX = useMotionValue(0);
  const targetTiltY = useMotionValue(0);
  const tiltX = useSpring(targetTiltX, { stiffness: 220, damping: 26, mass: 0.6 });
  const tiltY = useSpring(targetTiltY, { stiffness: 220, damping: 26, mass: 0.6 });

  const allow3DStage =
    !compact &&
    !prefersReducedMotion &&
    isDesktop &&
    stageMode === "3d" &&
    !hasInteracted &&
    inspectedSlotId === null;

  useEffect(() => {
    if (!allow3DStage) {
      targetTiltX.set(0);
      targetTiltY.set(0);
    }
  }, [allow3DStage, targetTiltX, targetTiltY]);

  const periods = useMemo(
    () => PERIODS_ALL.slice(0, config.slots),
    [config.slots],
  );
  const slots = useMemo(() => buildSandboxSlots(config), [config]);

  const slotMap = useMemo(() => {
    const map = new Map<string, SandboxSlot>();
    for (const s of slots) {
      map.set(`${s.day}-${s.period}`, s);
    }
    return map;
  }, [slots]);

  const inspectedSlot = useMemo(
    () => slots.find((s) => s.id === inspectedSlotId) ?? null,
    [inspectedSlotId, slots],
  );
  const spotlightInstructor = inspectedSlot?.instructor ?? null;

  const hasConflict = !config.r7Enforced || !config.jummah;
  const lensTarget =
    config.lens === "section"
      ? "Batch 58 B+C"
      : config.lens === "faculty"
        ? "Faculty EBH"
        : "Lab ACL-1";

  const statusText = !config.r7Enforced
    ? "R7 violation highlighted: EBH scheduled on Thursday off-day."
    : !config.jummah
      ? "Friday P4 Jummah window unlocked: CSE-3202 overlaps prayer window."
      : "Sample rules clean: 0 overlaps across active days.";

  const isDefault =
    config.jummah &&
    config.r7Enforced &&
    config.slots === 6 &&
    config.lens === "section" &&
    viewMode === getInitialSpecimenViewMode();

  // Trigger non-spammy confetti once when visitor restores conflict-free protection
  useEffect(() => {
    if (hasConflict) {
      wasConflictedRef.current = true;
      return;
    }
    if (wasConflictedRef.current && !hasCelebratedRef.current) {
      hasCelebratedRef.current = true;
      celebrateMilestone("playground");
      setCelebratedBadge(true);
    }
  }, [hasConflict]);

  // Escape clears crosshair spotlight cleanly
  useEffect(() => {
    if (!inspectedSlotId) return;
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") {
        setInspectedSlotId(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [inspectedSlotId]);

  const scrollWrapRef = useRef<HTMLDivElement>(null);
  const [canScrollRight, setCanScrollRight] = useState(false);

  useEffect(() => {
    const el = scrollWrapRef.current;
    if (!el || viewMode !== "matrix") {
      setCanScrollRight(false);
      return;
    }
    const updateFade = () => {
      setCanScrollRight(el.scrollWidth - el.clientWidth - el.scrollLeft > 4);
    };
    updateFade();
    el.addEventListener("scroll", updateFade, { passive: true });
    window.addEventListener("resize", updateFade);
    return () => {
      el.removeEventListener("scroll", updateFade);
      window.removeEventListener("resize", updateFade);
    };
  }, [viewMode, periods.length]);

  const flattenOnInteract = () => {
    if (!hasInteracted) setHasInteracted(true);
  };

  const handleStagePointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (prefersReducedMotion || event.pointerType !== "mouse") return;
    const rect = event.currentTarget.getBoundingClientRect();
    const px = event.clientX - rect.left;
    const py = event.clientY - rect.top;
    event.currentTarget.style.setProperty("--mx", `${px}px`);
    event.currentTarget.style.setProperty("--my", `${py}px`);

    if (!allow3DStage) return;
    const nx = (px / Math.max(1, rect.width) - 0.5) * 2; // [-1, 1]
    const ny = (py / Math.max(1, rect.height) - 0.5) * 2; // [-1, 1]
    targetTiltY.set(Number((nx * 5.5).toFixed(2)));
    targetTiltX.set(Number((-ny * 4.5).toFixed(2)));
  };

  const handleStagePointerLeave = () => {
    targetTiltX.set(0);
    targetTiltY.set(0);
  };

  const handleReset = () => {
    resetSpecimen();
    setInspectedSlotId(null);
    setHasInteracted(true);
  };

  const toggleSlotCrosshair = (slot: SandboxSlot) => {
    flattenOnInteract();
    setInspectedSlotId((prev) => (prev === slot.id ? null : slot.id));
  };

  return (
    <div style={!compact && isDesktop ? { perspective: "1400px" } : undefined}>
      <motion.section
        aria-label="Illustrative timetable rule preview"
        data-stage-mode={allow3DStage ? "3d" : "flat"}
        style={
          !compact && isDesktop && !prefersReducedMotion
            ? {
                rotateX: tiltX,
                rotateY: tiltY,
                transformStyle: "preserve-3d",
              }
            : undefined
        }
        onPointerMove={handleStagePointerMove}
        onPointerLeave={handleStagePointerLeave}
        onFocusCapture={flattenOnInteract}
        className="ledger-sheet observatory-sheen overflow-hidden transition-shadow"
      >
        {/* Permanent Honest Preview Disclosure Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-4 py-2.5 text-[12px] text-[var(--ink-secondary)]">
          <div className="flex items-center gap-2">
            <Info
              size={15}
              className="shrink-0 text-[var(--accent-brand)]"
              aria-hidden="true"
            />
            <span className="font-medium text-[var(--ink-primary)]">
              Illustrative sample schedule — interactive preview only, not a live CP-SAT solver run.
            </span>
          </div>

          <div className="flex items-center gap-2">
            {!compact && isDesktop && !prefersReducedMotion && (
              <div
                role="group"
                aria-label="Preview stage perspective"
                className="inline-flex h-[26px] items-center rounded-[5px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-0.5 text-[11px]"
              >
                <button
                  type="button"
                  aria-pressed={allow3DStage}
                  onClick={() => {
                    setStageMode("3d");
                    setHasInteracted(false);
                    setInspectedSlotId(null);
                  }}
                  className={cn(
                    "inline-flex h-[20px] cursor-pointer items-center gap-1 rounded-[3px] px-2 font-medium transition-colors",
                    allow3DStage
                      ? "bg-[var(--bg-raised)] font-semibold text-[var(--ink-primary)]"
                      : "text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]",
                  )}
                >
                  <Cube size={11} aria-hidden="true" />
                  <span>3D Stage</span>
                </button>
                <button
                  type="button"
                  aria-pressed={!allow3DStage}
                  onClick={() => {
                    setStageMode("flat");
                    setHasInteracted(true);
                  }}
                  className={cn(
                    "inline-flex h-[20px] cursor-pointer items-center gap-1 rounded-[3px] px-2 font-medium transition-colors",
                    !allow3DStage
                      ? "bg-[var(--bg-raised)] font-semibold text-[var(--ink-primary)]"
                      : "text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]",
                  )}
                >
                  <Square size={11} aria-hidden="true" />
                  <span>Flat 2D</span>
                </button>
              </div>
            )}

            {!isDefault && (
              <button
                type="button"
                onClick={handleReset}
                className="inline-flex h-[26px] cursor-pointer items-center gap-1 rounded-[5px] border border-[var(--border-control)] bg-[var(--bg-elevated)] px-2 text-[11.5px] font-medium text-[var(--ink-primary)] hover:bg-[var(--surface-hover)]"
              >
                <ArrowsCounterClockwise size={12} aria-hidden="true" />
                <span>Reset</span>
              </button>
            )}
          </div>
        </div>

        {/* User-Controlled Rule Toggles & Lens Bar (Zero Auto-Loops) */}
        <div className="flex flex-col gap-3 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-3">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            {/* Lens Segmented Control */}
            <div
              role="group"
              aria-label="Schedule viewing lens"
              className="inline-flex h-[36px] items-center rounded-[var(--r-control)] border border-[var(--border-control)] bg-[var(--bg-elevated)] p-0.5"
            >
              {LENS_OPTIONS.map((item) => {
                const active = config.lens === item.value;
                return (
                  <button
                    key={item.value}
                    type="button"
                    aria-pressed={active}
                    onClick={() => {
                      flattenOnInteract();
                      setInspectedSlotId(null);
                      setLens(item.value);
                    }}
                    className={cn(
                      TOUCH_TAP_CLASS,
                      "relative h-[30px] cursor-pointer rounded-[5px] px-3 text-[12.5px] whitespace-nowrap transition-colors",
                      active
                        ? "font-semibold text-[var(--ink-primary)]"
                        : "font-medium text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]",
                    )}
                  >
                    {active && (
                      <motion.span
                        layoutId="specimen-lens-pill"
                        transition={SPRING_LAYOUT}
                        className="absolute inset-0 rounded-[5px] border border-[var(--border-strong)] bg-[var(--bg-raised)]"
                        aria-hidden="true"
                      />
                    )}
                    <span className="reserved-bold relative z-10" data-label={item.label}>
                      {item.label}
                    </span>
                  </button>
                );
              })}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {/* R15 6 vs 7 Slot Control */}
              <div
                role="group"
                aria-label="Daily period grid count"
                className="inline-flex h-[36px] items-center rounded-[var(--r-control)] border border-[var(--border-control)] bg-[var(--bg-elevated)] p-0.5"
              >
                {([6, 7] as const).map((slotCount) => {
                  const active = config.slots === slotCount;
                  const label = slotCount === 6 ? "6-Slot" : "7-Slot";
                  return (
                    <button
                      key={slotCount}
                      type="button"
                      aria-pressed={active}
                      onClick={() => {
                        flattenOnInteract();
                        setSlots(slotCount);
                      }}
                      className={cn(
                        TOUCH_TAP_CLASS,
                        "relative h-[30px] cursor-pointer rounded-[5px] px-2.5 text-[12px] whitespace-nowrap transition-colors",
                        active
                          ? "font-semibold text-[var(--ink-primary)]"
                          : "font-medium text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]",
                      )}
                    >
                      {active && (
                        <motion.span
                          layoutId="specimen-slots-pill"
                          transition={SPRING_LAYOUT}
                          className="absolute inset-0 rounded-[5px] border border-[var(--border-strong)] bg-[var(--bg-raised)] shadow-[var(--highlight-top)]"
                          aria-hidden="true"
                        />
                      )}
                      <span className="relative z-10">{label}</span>
                    </button>
                  );
                })}
              </div>

              {/* Matrix / List View Switch */}
              <div
                role="group"
                aria-label="Preview layout format"
                className="inline-flex h-[36px] items-center rounded-[var(--r-control)] border border-[var(--border-control)] bg-[var(--bg-elevated)] p-0.5"
              >
                {VIEW_OPTIONS.map(({ value, label, Icon }) => {
                  const active = viewMode === value;
                  return (
                    <button
                      key={value}
                      type="button"
                      aria-pressed={active}
                      onClick={() => {
                        flattenOnInteract();
                        setViewMode(value);
                      }}
                      className={cn(
                        TOUCH_TAP_CLASS,
                        "relative inline-flex h-[30px] cursor-pointer items-center gap-1.5 rounded-[5px] px-2.5 text-[12px] whitespace-nowrap transition-colors",
                        active
                          ? "font-semibold text-[var(--ink-primary)]"
                          : "font-medium text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]",
                      )}
                    >
                      {active && (
                        <motion.span
                          layoutId="specimen-view-pill"
                          transition={SPRING_LAYOUT}
                          className="absolute inset-0 rounded-[5px] bg-[var(--surface-active)]"
                          aria-hidden="true"
                        />
                      )}
                      <Icon size={14} className="relative z-10" aria-hidden="true" />
                      <span className="relative z-10">{label}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Rule Switches + Status Line */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
              <label
                htmlFor="specimen-jummah-switch"
                className="inline-flex min-h-[32px] cursor-pointer items-center gap-2 text-[12.5px] font-medium text-[var(--ink-primary)]"
              >
                <Switch
                  id="specimen-jummah-switch"
                  checked={config.jummah}
                  onCheckedChange={(checked) => {
                    flattenOnInteract();
                    toggleJummah(checked);
                  }}
                />
                <span className="whitespace-nowrap">Friday P4 Jummah Lock</span>
              </label>

              <label
                htmlFor="specimen-r7-switch"
                className="inline-flex min-h-[32px] cursor-pointer items-center gap-2 text-[12.5px] font-medium text-[var(--ink-primary)]"
              >
                <Switch
                  id="specimen-r7-switch"
                  checked={config.r7Enforced}
                  onCheckedChange={(checked) => {
                    flattenOnInteract();
                    toggleR7(checked);
                  }}
                />
                <span className="whitespace-nowrap">R7 Faculty Off-Day (EBH)</span>
              </label>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Badge tone="neutral" mono>
                {lensTarget}
              </Badge>
              {celebratedBadge && !hasConflict && (
                <Badge tone="lab" data-testid="specimen-protected-badge">
                  Protected
                </Badge>
              )}
              <Badge tone={hasConflict ? "conflict" : "lab"}>
                {hasConflict ? (
                  <WarningCircle size={13} aria-hidden="true" />
                ) : (
                  <CheckCircle size={13} aria-hidden="true" />
                )}
                <span>{hasConflict ? "Rule conflict" : "Rules satisfied"}</span>
              </Badge>
            </div>
          </div>

          <p className="text-[12px] text-[var(--ink-secondary)]">{statusText}</p>
        </div>

        {/* Main Preview Content */}
        <div className="bg-[var(--bg-elevated)] p-3 sm:p-4">
          {viewMode === "matrix" ? (
            <div
              ref={scrollWrapRef}
              style={
                canScrollRight
                  ? {
                      maskImage:
                        "linear-gradient(to right, black calc(100% - 22px), transparent)",
                      WebkitMaskImage:
                        "linear-gradient(to right, black calc(100% - 22px), transparent)",
                    }
                  : undefined
              }
              className="overflow-x-auto pb-1"
            >
              <table className="w-full min-w-[540px] border-collapse text-left">
                <thead>
                  <tr className="border-b border-[var(--border-subtle)]">
                    <th
                      scope="col"
                      className="w-[42px] py-2 pr-1.5 text-[11px] font-semibold tracking-[0.04em] text-[var(--ink-muted)] uppercase"
                    >
                      Day
                    </th>
                    {periods.map((period) => (
                      <th
                        key={period.idx}
                        scope="col"
                        className={cn(
                          "border-l border-[var(--border-subtle)] px-1.5 py-2 align-bottom",
                          compact ? "min-w-[76px]" : "min-w-[82px]",
                        )}
                      >
                        <div className="font-mono-tabular text-[11px] font-semibold tracking-[0.03em] text-[var(--ink-primary)]">
                          {period.code}
                        </div>
                        <div className="font-mono-tabular text-[10.5px] font-normal text-[var(--ink-muted)]">
                          {period.time}
                        </div>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-subtle)]">
                  {SANDBOX_DAYS.map((day) => (
                    <tr key={day} className="align-top">
                      <th
                        scope="row"
                        className="py-2.5 pr-2 font-mono-tabular text-[12px] font-medium text-[var(--ink-secondary)]"
                      >
                        {day}
                      </th>
                      {periods.map((period) => {
                        const slot = slotMap.get(`${day}-${period.idx}`);
                        if (!slot) {
                          return (
                            <td
                              key={`${day}-${period.idx}`}
                              className="border-l border-[var(--border-subtle)] p-1.5"
                            >
                              <div
                                className="h-[42px] rounded-[4px] border border-dashed border-[var(--border-subtle)]/70"
                                aria-hidden="true"
                              />
                            </td>
                          );
                        }

                        const isSelected = inspectedSlotId === slot.id;
                        const isSpotlit =
                          spotlightInstructor !== null &&
                          slot.instructor === spotlightInstructor;
                        const isDimmed =
                          spotlightInstructor !== null && !isSpotlit;
                        const isLockSeal =
                          slot.id === "jummah-lock" || slot.id === "ebh-r7-thu";

                        const cellButton = (
                          <motion.div
                            key={slot.id}
                            layout={!prefersReducedMotion}
                            transition={
                              prefersReducedMotion ? { duration: 0 } : SPRING_LAYOUT
                            }
                            animate={{ opacity: isDimmed ? 0.42 : 1 }}
                          >
                            <button
                              type="button"
                              aria-pressed={isSelected}
                              data-testid={`specimen-cell-${slot.id}`}
                              data-spotlit={isSpotlit ? "true" : "false"}
                              aria-label={`${slot.code} ${slot.actorOrGroup} ${slot.room}${slot.overrideNote ? `: ${slot.overrideNote}` : ""}`}
                              onClick={() => toggleSlotCrosshair(slot)}
                              className={cn(
                                TOUCH_TAP_CLASS,
                                slot.overrideNote && "slot-override-corner",
                                "flex w-full cursor-pointer flex-col gap-0.5 rounded-[5px] px-2 py-1.5 text-left transition-[box-shadow,transform]",
                                categoryClass(slot.category),
                                isSpotlit &&
                                  "ring-2 ring-[var(--accent-brand)] ring-offset-1 ring-offset-[var(--bg-elevated)]",
                              )}
                            >
                              <span className="flex items-center justify-between gap-1">
                                <span className="font-mono-tabular text-[11.5px] font-semibold leading-tight whitespace-nowrap">
                                  {slot.code}
                                </span>
                                {isLockSeal && (
                                  <motion.span
                                    initial={
                                      prefersReducedMotion
                                        ? false
                                        : { scale: 0.72, opacity: 0 }
                                    }
                                    animate={{ scale: 1, opacity: 1 }}
                                    transition={
                                      prefersReducedMotion
                                        ? { duration: 0 }
                                        : SPRING_LAYOUT
                                    }
                                    aria-hidden="true"
                                  >
                                    <Lock size={11} weight="bold" />
                                  </motion.span>
                                )}
                              </span>
                              <span className="text-[11px] leading-tight">
                                {slot.actorOrGroup}{" "}
                                <span className="font-mono-tabular whitespace-nowrap">
                                  {slot.room}
                                </span>
                              </span>
                            </button>
                          </motion.div>
                        );

                        return (
                          <td
                            key={`${day}-${period.idx}`}
                            className="border-l border-[var(--border-subtle)] p-1.5"
                          >
                            {slot.overrideNote ? (
                              <Tooltip>
                                <TooltipTrigger asChild>{cellButton}</TooltipTrigger>
                                <TooltipContent>{slot.overrideNote}</TooltipContent>
                              </Tooltip>
                            ) : (
                              cellButton
                            )}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="divide-y divide-[var(--border-subtle)] border-t border-b border-[var(--border-subtle)]">
              {slots.map((slot) => {
                const pInfo = PERIODS_ALL.find((p) => p.idx === slot.period);
                const isSelected = inspectedSlotId === slot.id;
                const isSpotlit =
                  spotlightInstructor !== null &&
                  slot.instructor === spotlightInstructor;
                const isDimmed = spotlightInstructor !== null && !isSpotlit;
                return (
                  <button
                    key={slot.id}
                    type="button"
                    aria-pressed={isSelected}
                    data-testid={`specimen-list-${slot.id}`}
                    onClick={() => toggleSlotCrosshair(slot)}
                    className={cn(
                      TOUCH_TAP_CLASS,
                      "grid w-full cursor-pointer grid-cols-[54px_76px_minmax(0,1fr)_auto] items-center gap-3 px-2 py-2.5 text-left text-[13px] transition-opacity",
                      isDimmed && "opacity-42",
                      isSpotlit && "bg-[var(--surface-hover)]",
                    )}
                  >
                    <span className="font-mono-tabular text-[12px] font-medium text-[var(--ink-secondary)]">
                      {slot.day}
                    </span>
                    <span className="font-mono-tabular text-[12px] text-[var(--ink-muted)] whitespace-nowrap">
                      {pInfo?.code} · {pInfo?.time}
                    </span>
                    <div className="flex min-w-0 flex-wrap items-center gap-2">
                      <span className="font-mono-tabular font-semibold text-[var(--ink-primary)] whitespace-nowrap">
                        {slot.code}
                      </span>
                      <span className="text-[12.5px] text-[var(--ink-secondary)]">
                        {slot.actorOrGroup}
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <Badge
                        tone={
                          slot.category === "block"
                            ? "conflict"
                            : slot.category === "joint"
                              ? "joint"
                              : slot.category
                        }
                        mono
                      >
                        {slot.room}
                      </Badge>
                    </div>
                  </button>
                );
              })}
            </div>
          )}

          {/* Inline Click-to-Inspect Crosshair Provenance Bar */}
          {inspectedSlot && (
            <div
              data-testid="specimen-provenance-bar"
              aria-live="polite"
              className="mt-3 flex flex-wrap items-center justify-between gap-2.5 rounded-[var(--r-control)] border border-[var(--accent-brand-border)] bg-[var(--bg-surface)] px-3 py-2 text-[12px]"
            >
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span className="font-mono-tabular font-semibold text-[var(--accent-brand)] whitespace-nowrap">
                  {inspectedSlot.code}
                </span>
                <span className="font-semibold text-[var(--ink-primary)]">
                  {inspectedSlot.courseTitle}
                </span>
                <span className="text-[var(--ink-secondary)]">
                  Instructor:{" "}
                  <strong className="font-mono-tabular font-semibold text-[var(--ink-primary)]">
                    {inspectedSlot.instructor}
                  </strong>
                </span>
                <span className="font-mono-tabular text-[var(--ink-secondary)] whitespace-nowrap">
                  Room: {inspectedSlot.room}
                </span>
                <span className="text-[var(--ink-secondary)]">
                  {inspectedSlot.cohort}
                </span>
                <Badge
                  tone={
                    inspectedSlot.category === "block"
                      ? "conflict"
                      : inspectedSlot.category === "joint"
                        ? "joint"
                        : inspectedSlot.category
                  }
                >
                  {inspectedSlot.ruleStatus}
                </Badge>
              </div>
              <button
                type="button"
                onClick={() => setInspectedSlotId(null)}
                aria-label="Clear slot highlight"
                className="inline-flex h-[24px] cursor-pointer items-center gap-1 rounded-[4px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 text-[11px] font-medium text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]"
              >
                <X size={12} aria-hidden="true" />
                <span>Clear</span>
              </button>
            </div>
          )}

          {/* Restrained Legend Bar */}
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-subtle)] pt-3 text-[11.5px] text-[var(--ink-secondary)]">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
              <span className="inline-flex items-center gap-1.5">
                <span
                  className="h-2.5 w-2.5 rounded-[2px] bg-[var(--sem-theory-bar)]"
                  aria-hidden="true"
                />
                Theory
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span
                  className="h-2.5 w-2.5 rounded-[2px] bg-[var(--sem-lab-bar)]"
                  aria-hidden="true"
                />
                Lab / Sessional
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span
                  className="h-2.5 w-2.5 rounded-[2px] bg-[var(--sem-joint-bar)]"
                  aria-hidden="true"
                />
                Joint B+C
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span
                  className="h-2.5 w-2.5 rounded-[2px] bg-[var(--sem-conflict-bar)]"
                  aria-hidden="true"
                />
                Hard Block / Rule Alert
              </span>
            </div>
            <span className="font-mono-tabular text-[11px] text-[var(--ink-muted)]">
              Click any slot to spotlight instructor · Hover corner-marked slots
            </span>
          </div>
        </div>
      </motion.section>
    </div>
  );
}
