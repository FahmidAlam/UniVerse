import { X } from "@phosphor-icons/react";
import { motion, useReducedMotion } from "motion/react";
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import {
  Group,
  Panel,
  Separator,
  type Layout,
} from "react-resizable-panels";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/Dialog";
import { cn } from "@/lib/utils";

interface MasterDetailShellProps {
  detailOpen: boolean;
  onRequestClose: () => void;
  detailTitle: string;
  detailSubtitle?: string;
  master: ReactNode;
  detail: ReactNode;
  storageKey?: string;
  className?: string;
}

const DEFAULT_STORAGE_KEY = "universe-master-detail-split";

function readStoredLayout(key: string): Layout | undefined {
  if (typeof window === "undefined") return undefined;
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return undefined;
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const masterVal = Number(parsed?.master);
    const inspectorVal = Number(parsed?.inspector);
    if (
      Number.isFinite(masterVal) &&
      Number.isFinite(inspectorVal) &&
      masterVal >= 48 &&
      masterVal <= 76 &&
      inspectorVal >= 24 &&
      inspectorVal <= 48
    ) {
      return { master: masterVal, inspector: inspectorVal };
    }
    return undefined;
  } catch {
    return undefined;
  }
}

function writeStoredLayout(key: string, layout: Layout): void {
  if (typeof window === "undefined") return;
  try {
    const masterVal = layout.master;
    const inspectorVal = layout.inspector;
    if (
      typeof masterVal === "number" &&
      typeof inspectorVal === "number" &&
      Number.isFinite(masterVal) &&
      Number.isFinite(inspectorVal)
    ) {
      window.localStorage.setItem(
        key,
        JSON.stringify({
          master: Math.round(masterVal * 10) / 10,
          inspector: Math.round(inspectorVal * 10) / 10,
        }),
      );
    }
  } catch {
    // Ignore storage quota or sandbox errors
  }
}

export function MasterDetailShell({
  detailOpen,
  onRequestClose,
  detailTitle,
  detailSubtitle,
  master,
  detail,
  storageKey = DEFAULT_STORAGE_KEY,
  className,
}: MasterDetailShellProps) {
  const prefersReducedMotion = useReducedMotion() ?? false;
  const [isDesktop, setIsDesktop] = useState(() =>
    typeof window !== "undefined" && typeof window.matchMedia === "function"
      ? window.matchMedia("(min-width: 1100px)").matches
      : true,
  );

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
      return;
    }
    const mql = window.matchMedia("(min-width: 1100px)");
    const onChange = (e: MediaQueryListEvent) => setIsDesktop(e.matches);
    setIsDesktop(mql.matches);
    mql.addEventListener("change", onChange);
    return () => mql.removeEventListener("change", onChange);
  }, []);

  const initialLayout = useMemo(
    () => readStoredLayout(storageKey),
    [storageKey],
  );

  const handleLayoutChanged = useCallback(
    (layout: Layout, meta?: { isUserInteraction?: boolean }) => {
      if (meta?.isUserInteraction === false) return;
      writeStoredLayout(storageKey, layout);
    },
    [storageKey],
  );

  const inspectorHeader = (
    <div className="flex items-start justify-between gap-3 border-b border-[var(--border-subtle)] px-5 py-4">
      <div className="min-w-0">
        <h2 className="truncate text-[16px] font-semibold tracking-[-0.015em] text-[var(--ink-primary)]">
          {detailTitle}
        </h2>
        {detailSubtitle && (
          <p className="mt-0.5 truncate text-[12px] text-[var(--ink-secondary)]">
            {detailSubtitle}
          </p>
        )}
      </div>
      <button
        type="button"
        onClick={onRequestClose}
        aria-label="Close detail inspector"
        data-testid="inspector-close-btn"
        className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[var(--r-control)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--ink-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--ink-primary)]"
      >
        <X size={16} aria-hidden="true" />
      </button>
    </div>
  );

  const supportsResizablePanels = typeof ResizeObserver === "function";

  if (isDesktop && detailOpen && supportsResizablePanels) {
    return (
      <Group
        orientation="horizontal"
        defaultLayout={initialLayout}
        onLayoutChanged={handleLayoutChanged}
        data-testid="master-detail-split-group"
        className={cn("resizable-split-group items-start", className)}
      >
        <Panel
          id="master"
          defaultSize="64%"
          minSize="48%"
          style={{ overflow: "visible" }}
          className="min-w-0"
        >
          <div className="min-w-0 pr-1.5">{master}</div>
        </Panel>

        <Separator
          aria-label="Resize detail inspector"
          data-testid="master-detail-resize-handle"
          className="resizable-split-separator no-print group relative mx-0.5 flex w-2 shrink-0 cursor-col-resize items-stretch justify-center self-stretch outline-none"
        >
          <span
            aria-hidden="true"
            className="my-2 w-[1px] rounded-full bg-[var(--border-subtle)] transition-all duration-150 group-hover:w-[2px] group-hover:bg-[var(--accent-brand)] group-focus-visible:w-[2px] group-focus-visible:bg-[var(--accent-brand)] group-data-[separator=active]:w-[2px] group-data-[separator=active]:bg-[var(--accent-brand)]"
          />
          <span
            aria-hidden="true"
            className="pointer-events-none absolute top-1/2 h-8 w-1.5 -translate-y-1/2 rounded-full border border-[var(--border-strong)] bg-[var(--bg-elevated)] opacity-0 shadow-sm transition-opacity duration-150 group-hover:opacity-100 group-focus-visible:opacity-100 group-data-[separator=active]:opacity-100"
          />
        </Separator>

        <Panel
          id="inspector"
          defaultSize="36%"
          minSize="24%"
          maxSize="48%"
          style={{ overflow: "visible" }}
          className="min-w-0"
        >
          <motion.aside
            aria-label={detailTitle}
            data-testid="master-detail-inspector"
            initial={prefersReducedMotion ? false : { opacity: 0, x: 16 }}
            animate={{ opacity: 1, x: 0 }}
            transition={{ duration: 0.19, ease: [0.16, 1, 0.3, 1] }}
            className="ledger-sheet no-print sticky top-[68px] ml-1.5 flex max-h-[calc(100dvh-84px)] flex-col overflow-hidden"
          >
            {inspectorHeader}
            <div className="flex-1 overflow-y-auto px-5 py-4">{detail}</div>
          </motion.aside>
        </Panel>
      </Group>
    );
  }

  return (
    <div
      className={cn(
        "min-w-0",
        isDesktop && detailOpen
          ? "grid grid-cols-1 items-start gap-5 lg:grid-cols-[minmax(0,1.22fr)_minmax(340px,460px)]"
          : "",
        className,
      )}
    >
      <div className="min-w-0">{master}</div>

      {isDesktop && detailOpen && !supportsResizablePanels && (
        <aside
          aria-label={detailTitle}
          data-testid="master-detail-inspector"
          className="ledger-sheet no-print sticky top-[68px] flex max-h-[calc(100dvh-84px)] flex-col overflow-hidden"
        >
          {inspectorHeader}
          <div className="flex-1 overflow-y-auto px-5 py-4">{detail}</div>
        </aside>
      )}

      {/* Tablet / Mobile Slide-Over Radix Dialog (< 1100px) */}
      {!isDesktop && (
        <Dialog
          open={detailOpen}
          onOpenChange={(open) => {
            if (!open) onRequestClose();
          }}
        >
          <DialogContent
            aria-describedby={undefined}
            className="fixed inset-y-0 right-0 flex w-full max-w-[460px] flex-col rounded-none border-l border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-0"
          >
            <DialogTitle className="sr-only">{detailTitle}</DialogTitle>
            {detailSubtitle && (
              <DialogDescription className="sr-only">
                {detailSubtitle}
              </DialogDescription>
            )}
            {inspectorHeader}
            <div className="flex-1 overflow-y-auto px-5 py-4">{detail}</div>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}
