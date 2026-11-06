import React, { useCallback, useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { clsx } from "clsx";
import { IconX } from "@tabler/icons-react";
import { iconStroke } from "../../config/config";
import useFocusTrap from "./useFocusTrap";

/**
 * A drawer: a panel that slides in from the side of the screen.
 *
 * It behaves like the modal — the focus is trapped, `Escape` closes it and
 * the background scroll is locked.
 *
 * ```jsx
 * <Drawer open={open} onClose={close} title="Supplier details" side="right">
 *   …
 * </Drawer>
 * ```
 */
export default function Drawer({
  open,
  onClose,
  title = null,
  description = null,
  children,
  footer = null,
  side = "right",
  width = "max-w-md",
  closeOnBackdrop = true,
  closeOnEscape = true,
  className,
}) {
  const panelRef = useRef(null);

  const handleEscape = useCallback(() => {
    if (closeOnEscape && onClose) onClose();
  }, [closeOnEscape, onClose]);

  useFocusTrap(panelRef, Boolean(open), { onEscape: handleEscape });

  useEffect(() => {
    if (!open) return undefined;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previousOverflow;
    };
  }, [open]);

  if (!open) return null;

  const content = (
    <div className="fixed inset-0 z-[10000]">
      <div
        className="absolute inset-0 bg-black/50 backdrop-blur-[2px]"
        onClick={closeOnBackdrop ? onClose : undefined}
        aria-hidden="true"
      />
      <aside
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label={typeof title === "string" ? title : undefined}
        className={clsx(
          "absolute inset-y-0 flex w-full flex-col border-restro-border-green bg-background shadow-2xl",
          side === "left" ? "left-0 border-r" : "right-0 border-l",
          side === "left" ? width : width,
          className
        )}
      >
        <div className="flex items-start justify-between gap-4 border-b border-restro-border-green px-5 py-4">
          <div className="min-w-0">
            {title ? <h2 className="truncate text-lg font-bold text-foreground">{title}</h2> : null}
            {description ? <p className="mt-1 text-sm text-restro-text">{description}</p> : null}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close panel"
            className="rounded-full p-1.5 text-restro-text transition hover:bg-restro-bg-gray focus:outline-none focus-visible:ring-2 focus-visible:ring-restro-green"
          >
            <IconX size={20} stroke={iconStroke} />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-4">{children}</div>

        {footer ? (
          <div className="flex flex-wrap items-center justify-end gap-2 border-t border-restro-border-green bg-restro-bg-gray/30 px-5 py-3">
            {footer}
          </div>
        ) : null}
      </aside>
    </div>
  );

  if (typeof document === "undefined") return content;
  return createPortal(content, document.body);
}
