import {
  ArrowDown,
  Buildings,
  Desktop,
  DeviceMobile,
  FileXls,
  SlidersHorizontal,
} from "@phosphor-icons/react";
import { motion, useReducedMotion } from "motion/react";
import { useRef, useState, type PointerEvent } from "react";
import { AnimatedBeam } from "@/features/onboarding/components/AnimatedBeam";
import { cn } from "@/lib/utils";
import { LedgerMark } from "@/shared/components/LedgerMark";
import { TOUCH_TAP_CLASS } from "@/shared/lib/touch";
import { EASE_OUT } from "@/shared/motion/tokens";

type TopologyNodeId =
  | "distributions"
  | "policies"
  | "rooms"
  | "engine"
  | "web-console"
  | "mobile-app";

interface TopologyNodeMeta {
  id: TopologyNodeId;
  title: string;
  subtitle: string;
  caption: string;
  connectedTo: readonly TopologyNodeId[];
  Icon: typeof FileXls;
}

const INPUT_NODES: readonly TopologyNodeMeta[] = [
  {
    id: "distributions",
    title: "Course Distributions",
    subtitle: "Workbook sheets & section loads",
    caption:
      "Course Distribution workbooks supply course codes, credit hours, joint sections, and assigned instructors before solving.",
    connectedTo: ["distributions", "engine"],
    Icon: FileXls,
  },
  {
    id: "policies",
    title: "Faculty & Policy Rules",
    subtitle: "Committee rules & off-day bounds",
    caption:
      "Routine Committee scheduling rules, faculty off-day bounds, and Friday P4 Jummah blocks govern every valid slot.",
    connectedTo: ["policies", "engine"],
    Icon: SlidersHorizontal,
  },
  {
    id: "rooms",
    title: "Rooms & Lab Pools",
    subtitle: "RAB, RKB, ACL & ECL capacities",
    caption:
      "Active lecture rooms, gallery halls, and computing labs are matched by course tier and section capacity.",
    connectedTo: ["rooms", "engine"],
    Icon: Buildings,
  },
];

const HUB_NODE: TopologyNodeMeta = {
  id: "engine",
  title: "UniVerse CP-SAT Engine",
  subtitle: "FastAPI + OR-Tools solver",
  caption:
    "The FastAPI OR-Tools CP-SAT solver validates inputs across 20 checks and produces clash-free schedules persisted to Supabase.",
  connectedTo: [
    "distributions",
    "policies",
    "rooms",
    "engine",
    "web-console",
    "mobile-app",
  ],
  Icon: SlidersHorizontal,
};

const CLIENT_NODES: readonly TopologyNodeMeta[] = [
  {
    id: "web-console",
    title: "Admin Operations Portal (React Web)",
    subtitle: "Review, override, archive & print",
    caption:
      "Committee administrators review diffs, apply guarded slot overrides, print Landscape A4 day sheets, and publish versions.",
    connectedTo: ["engine", "web-console"],
    Icon: Desktop,
  },
  {
    id: "mobile-app",
    title: "Student & Teacher Mobile App (Flutter)",
    subtitle: "Android & iOS live schedules",
    caption:
      "Published routines and targeted cancellation broadcasts sync directly to students and instructors on Android and iOS.",
    connectedTo: ["engine", "mobile-app"],
    Icon: DeviceMobile,
  },
];

const ALL_NODES: readonly TopologyNodeMeta[] = [
  ...INPUT_NODES,
  HUB_NODE,
  ...CLIENT_NODES,
];

/**
 * Act III Connected Ecosystem Architecture.
 * Desktop (`>= 768px`): interactive 3 -> 1 -> 2 horizontal topology linked by AnimatedBeam curves.
 * Compact (`< 768px`): clean vertical architectural stack without horizontal SVG beams.
 */
export function EcosystemTopology({ className }: { className?: string }) {
  const [selectedId, setSelectedId] = useState<TopologyNodeId>("engine");
  const [hoveredId, setHoveredId] = useState<TopologyNodeId | null>(null);
  const prefersReducedMotion = useReducedMotion() ?? false;

  const containerRef = useRef<HTMLDivElement | null>(null);
  const distRef = useRef<HTMLButtonElement | null>(null);
  const policyRef = useRef<HTMLButtonElement | null>(null);
  const roomsRef = useRef<HTMLButtonElement | null>(null);
  const engineRef = useRef<HTMLButtonElement | null>(null);
  const webRef = useRef<HTMLButtonElement | null>(null);
  const mobileRef = useRef<HTMLButtonElement | null>(null);

  const activeId = hoveredId ?? selectedId;
  const activeMeta =
    ALL_NODES.find((node) => node.id === activeId) ?? HUB_NODE;

  const isHighlighted = (nodeId: TopologyNodeId) =>
    activeMeta.connectedTo.includes(nodeId);

  const isBeamActive = (from: TopologyNodeId, to: TopologyNodeId) =>
    activeId === from || activeId === to || activeId === "engine";

  const handleNodePointerMove = (event: PointerEvent<HTMLButtonElement>) => {
    if (prefersReducedMotion || event.pointerType !== "mouse") return;
    const rect = event.currentTarget.getBoundingClientRect();
    event.currentTarget.style.setProperty("--mx", `${event.clientX - rect.left}px`);
    event.currentTarget.style.setProperty("--my", `${event.clientY - rect.top}px`);
  };

  const renderNodeButton = (
    node: TopologyNodeMeta,
    ref?: React.RefObject<HTMLButtonElement | null>,
    isHub = false,
  ) => {
    const selected = activeId === node.id;
    const connected = isHighlighted(node.id);
    const { Icon } = node;

    return (
      <button
        key={node.id}
        ref={ref}
        type="button"
        aria-pressed={selectedId === node.id}
        data-testid={`topology-node-${node.id}`}
        onClick={() => setSelectedId(node.id)}
        onMouseEnter={() => setHoveredId(node.id)}
        onMouseLeave={() => setHoveredId(null)}
        onPointerMove={handleNodePointerMove}
        onFocus={() => setSelectedId(node.id)}
        className={cn(
          TOUCH_TAP_CLASS,
          "observatory-sheen tactile-card-lift relative z-10 flex w-full cursor-pointer items-center gap-3 overflow-hidden rounded-[var(--r-card)] border px-3.5 py-3 text-left transition-colors",
          isHub && "py-4",
          selected
            ? "border-[var(--accent-brand)] bg-[var(--bg-raised)] ring-1 ring-[var(--accent-brand-border)] shadow-[var(--highlight-top),var(--shadow-sheet)]"
            : connected
              ? "border-[var(--border-strong)] bg-[var(--bg-elevated)] shadow-[var(--highlight-top)]"
              : "border-[var(--border-subtle)] bg-[var(--bg-elevated)] opacity-80 hover:opacity-100",
        )}
      >
        <span
          className={cn(
            "relative z-10 flex h-9 w-9 shrink-0 items-center justify-center rounded-[var(--r-control)] border transition-colors",
            selected || isHub
              ? "border-[var(--accent-brand-border)] bg-[var(--accent-brand-soft)] text-[var(--accent-brand)]"
              : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--ink-secondary)]",
          )}
        >
          {isHub ? <LedgerMark size={20} /> : <Icon size={17} aria-hidden="true" />}
        </span>
        <span className="relative z-10 min-w-0 flex-1">
          <span className="block text-[13px] font-semibold leading-snug text-[var(--ink-primary)]">
            {node.title}
          </span>
          <span className="mt-0.5 block text-[11.5px] leading-snug text-[var(--ink-secondary)]">
            {node.subtitle}
          </span>
        </span>
      </button>
    );
  };

  return (
    <div
      data-testid="ecosystem-topology"
      className={cn("ledger-sheet overflow-hidden p-5 sm:p-6", className)}
    >
      {/* Desktop Horizontal 3 -> 1 -> 2 Beam Topology */}
      <div
        ref={containerRef}
        className="relative hidden items-center gap-8 md:grid md:grid-cols-[minmax(0,1fr)_minmax(0,0.92fr)_minmax(0,1fr)] lg:gap-12"
      >
        <AnimatedBeam
          containerRef={containerRef}
          fromRef={distRef}
          toRef={engineRef}
          curvature={24}
          active={activeId === "distributions" || activeId === "engine"}
          dimmed={!isBeamActive("distributions", "engine")}
        />
        <AnimatedBeam
          containerRef={containerRef}
          fromRef={policyRef}
          toRef={engineRef}
          curvature={0}
          delay={0.6}
          active={activeId === "policies" || activeId === "engine"}
          dimmed={!isBeamActive("policies", "engine")}
        />
        <AnimatedBeam
          containerRef={containerRef}
          fromRef={roomsRef}
          toRef={engineRef}
          curvature={-24}
          delay={1.2}
          active={activeId === "rooms" || activeId === "engine"}
          dimmed={!isBeamActive("rooms", "engine")}
        />
        <AnimatedBeam
          containerRef={containerRef}
          fromRef={engineRef}
          toRef={webRef}
          curvature={18}
          delay={0.4}
          active={activeId === "web-console" || activeId === "engine"}
          dimmed={!isBeamActive("engine", "web-console")}
        />
        <AnimatedBeam
          containerRef={containerRef}
          fromRef={engineRef}
          toRef={mobileRef}
          curvature={-18}
          delay={1.0}
          active={activeId === "mobile-app" || activeId === "engine"}
          dimmed={!isBeamActive("engine", "mobile-app")}
        />

        <div className="flex flex-col gap-3">
          {renderNodeButton(INPUT_NODES[0]!, distRef)}
          {renderNodeButton(INPUT_NODES[1]!, policyRef)}
          {renderNodeButton(INPUT_NODES[2]!, roomsRef)}
        </div>

        <div className="flex flex-col items-center justify-center">
          {renderNodeButton(HUB_NODE, engineRef, true)}
        </div>

        <div className="flex flex-col gap-4">
          {renderNodeButton(CLIENT_NODES[0]!, webRef)}
          {renderNodeButton(CLIENT_NODES[1]!, mobileRef)}
        </div>
      </div>

      {/* Compact (< 768px) Clean Vertical Stack without Horizontal SVG Beams */}
      <div className="flex flex-col gap-2.5 md:hidden">
        <div className="space-y-2">
          {INPUT_NODES.map((node) => renderNodeButton(node))}
        </div>
        <div className="flex justify-center py-0.5 text-[var(--accent-brand)]" aria-hidden="true">
          <ArrowDown size={16} />
        </div>
        {renderNodeButton(HUB_NODE, undefined, true)}
        <div className="flex justify-center py-0.5 text-[var(--accent-brand)]" aria-hidden="true">
          <ArrowDown size={16} />
        </div>
        <div className="space-y-2">
          {CLIENT_NODES.map((node) => renderNodeButton(node))}
        </div>
      </div>

      {/* Truthful 1-sentence Interactive Node Caption */}
      <div
        aria-live="polite"
        data-testid="topology-caption"
        className="mt-5 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-subtle)] pt-3.5 text-[13px]"
      >
        <motion.p
          key={activeMeta.id}
          initial={prefersReducedMotion ? false : { opacity: 0, y: 4 }}
          animate={{ opacity: 1, y: 0 }}
          transition={
            prefersReducedMotion ? { duration: 0 } : { duration: 0.16, ease: EASE_OUT }
          }
          className="text-[var(--ink-secondary)]"
        >
          <strong className="font-semibold text-[var(--ink-primary)]">
            {activeMeta.title}:{" "}
          </strong>
          {activeMeta.caption}
        </motion.p>
        <span className="font-mono-tabular text-[11px] text-[var(--ink-muted)]">
          Select or focus any node to inspect flow
        </span>
      </div>
    </div>
  );
}
