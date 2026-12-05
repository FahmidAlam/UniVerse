import * as DialogPrimitive from "@radix-ui/react-dialog";
import type { ComponentPropsWithoutRef } from "react";
import { cn } from "@/lib/utils";

export const Dialog = DialogPrimitive.Root;
export const DialogTrigger = DialogPrimitive.Trigger;
export const DialogPortal = DialogPrimitive.Portal;
export const DialogClose = DialogPrimitive.Close;
export const DialogTitle = DialogPrimitive.Title;
export const DialogDescription = DialogPrimitive.Description;

export function DialogOverlay({
  className,
  ...props
}: ComponentPropsWithoutRef<typeof DialogPrimitive.Overlay>) {
  return (
    <DialogPrimitive.Overlay
      className={cn(
        "fixed inset-0 z-[60] bg-[oklch(0.140_0.014_260_/_0.56)] backdrop-blur-[1px]",
        className,
      )}
      {...props}
    />
  );
}

const HAS_EXPLICIT_POSITION_RE =
  /(?:^|\s)(?:inset(?:-[xy])?-|top-|bottom-|left-|right-|translate-[xy]-|-translate-[xy]-)/;

export function DialogContent({
  className,
  overlayClassName,
  ...props
}: ComponentPropsWithoutRef<typeof DialogPrimitive.Content> & {
  overlayClassName?: string;
}) {
  const hasExplicitPosition = HAS_EXPLICIT_POSITION_RE.test(className ?? "");

  return (
    <DialogPortal>
      <DialogOverlay className={overlayClassName} />
      <DialogPrimitive.Content
        className={cn(
          "ledger-popover fixed z-[61] opacity-100 focus:outline-none",
          !hasExplicitPosition &&
            "left-1/2 top-1/2 w-[calc(100%-32px)] max-w-[520px] max-h-[85vh] -translate-x-1/2 -translate-y-1/2 overflow-y-auto p-5",
          className,
        )}
        {...props}
      />
    </DialogPortal>
  );
}
