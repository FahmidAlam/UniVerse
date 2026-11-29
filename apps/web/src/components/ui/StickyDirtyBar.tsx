import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { Button } from "@/components/ui/Button";
import {
  StatefulButton,
  type StatefulButtonState,
} from "@/components/ui/StatefulButton";
import { cn } from "@/lib/utils";

interface StickyDirtyBarProps {
  isDirty: boolean;
  isSaving?: boolean;
  saveState?: StatefulButtonState;
  message?: string;
  saveLabel?: string;
  discardLabel?: string;
  docked?: boolean;
  onDiscard: () => void;
  onSave?: () => void;
  formId?: string;
  className?: string;
}

export function StickyDirtyBar({
  isDirty,
  isSaving = false,
  saveState,
  message = "Unsaved changes ready to review",
  saveLabel = "Save Changes",
  discardLabel = "Discard",
  docked = false,
  onDiscard,
  onSave,
  formId,
  className,
}: StickyDirtyBarProps) {
  const prefersReducedMotion = useReducedMotion() ?? false;
  const resolvedState: StatefulButtonState =
    saveState ?? (isSaving ? "loading" : "idle");

  return (
    <AnimatePresence initial={false}>
      {isDirty && (
        <motion.div
          role="region"
          aria-label="Unsaved changes"
          data-testid="sticky-dirty-bar"
          initial={prefersReducedMotion ? false : { opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          exit={prefersReducedMotion ? undefined : { opacity: 0, y: 6 }}
          transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
          className={cn(
            docked ? "mt-6" : "sticky bottom-3 z-20 mt-6",
            "flex flex-wrap items-center justify-between gap-3 rounded-[var(--r-card)] border border-[var(--border-control)] bg-[var(--bg-elevated)] px-4 py-2.5 shadow-[var(--shadow-popover)]",
            className,
          )}
        >
          <div className="flex items-center gap-2 text-[12.5px] font-medium text-[var(--ink-primary)]">
            <span
              className="h-2 w-2 shrink-0 rounded-full bg-[var(--sem-joint-bar)]"
              aria-hidden="true"
            />
            <span>{message}</span>
          </div>

          <div className="flex items-center gap-2">
            <Button
              variant="secondary"
              size="sm"
              disabled={isSaving || resolvedState === "loading"}
              onClick={onDiscard}
            >
              {discardLabel}
            </Button>
            <StatefulButton
              variant="primary"
              size="sm"
              state={resolvedState}
              loadingText="Saving..."
              successText="Saved"
              errorText="Retry Save"
              type={formId ? "submit" : "button"}
              form={formId}
              disabled={isSaving}
              onClick={formId ? undefined : onSave}
            >
              {saveLabel}
            </StatefulButton>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
