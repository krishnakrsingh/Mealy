import React, { useCallback, useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { clsx } from "clsx";
import { IconAlertTriangle, IconLoader2, IconX } from "@tabler/icons-react";
import { iconStroke } from "../../config/config";
import useFocusTrap from "./useFocusTrap";

const SIZE_CLASSES = {
  xs: "max-w-xs",
  sm: "max-w-sm",
  md: "max-w-lg",
  lg: "max-w-2xl",
  xl: "max-w-4xl",
  full: "max-w-[95vw]",
};

/**
 * A modal dialog.
 *
 * - the focus is trapped inside the dialog and restored on close,
 * - `Escape` closes it,
 * - the backdrop closes it (unless `closeOnBackdrop` is `false`),
 * - the background scroll is locked while the dialog is open.
 *
 * ```jsx
 * <Modal open={open} onClose={close} title="Create supplier" footer={<button/>}>
 *   â€¦
 * </Modal>
 * ```
 */
export default function Modal({
  open,
  onClose,
  title = null,
  description = null,
  children,
  footer = null,
  size = "md",
  closeOnBackdrop = true,
  closeOnEscape = true,
  showCloseButton = true,
  className,
  bodyClassName,
  initialFocusRef = null,
}) {
  const panelRef = useRef(null);
  const mounted = useRef(false);

  useEffect(() => {
    mounted.current = true;
  }, []);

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
    <div className="fixed inset-0 z-[10000] flex items-end justify-center overflow-y-auto p-0 sm:items-center sm:p-4">
      <div
        className="fixed inset-0 bg-black/50 backdrop-blur-[2px] motion-safe:animate-[fadeIn_150ms_ease-out]"
        onClick={closeOnBackdrop ? onClose : undefined}
        aria-hidden="true"
      />

      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label={typeof title === "string" ? title : undefined}
        className={clsx(
          "relative z-10 flex max-h-[92vh] w-full flex-col overflow-hidden rounded-t-2xl border border-restro-border-green bg-background shadow-2xl sm:rounded-2xl",
          SIZE_CLASSES[size] || SIZE_CLASSES.md,
          className
        )}
      >
        {title || showCloseButton ? (
          <div className="flex items-start justify-between gap-4 border-b border-restro-border-green px-5 py-4">
            <div className="min-w-0">
              {title ? (
                <h2 className="truncate text-lg font-bold text-foreground">{title}</h2>
              ) : null}
              {description ? <p className="mt-1 text-sm text-restro-text">{description}</p> : null}
            </div>
            {showCloseButton ? (
              <button
                type="button"
                onClick={onClose}
                aria-label="Close dialog"
                className="rounded-full p-1.5 text-restro-text transition hover:bg-restro-bg-gray focus:outline-none focus-visible:ring-2 focus-visible:ring-restro-green"
              >
                <IconX size={20} stroke={iconStroke} />
              </button>
            ) : null}
          </div>
        ) : null}

        <div className={clsx("flex-1 overflow-y-auto px-5 py-4", bodyClassName)}>{children}</div>

        {footer ? (
          <div className="flex flex-wrap items-center justify-end gap-2 border-t border-restro-border-green bg-restro-bg-gray/30 px-5 py-3">
            {footer}
          </div>
        ) : null}
      </div>
    </div>
  );

  if (typeof document === "undefined") return content;
  return createPortal(content, document.body);
}

/**
 * A confirmation dialog.
 *
 * ```jsx
 * <ConfirmDialog
 *   open={open}
 *   onClose={close}
 *   onConfirm={remove}
 *   title="Delete supplier?"
 *   message="This cannot be undone."
 * />
 * ```
 */
export function ConfirmDialog({
  open,
  onClose,
  onConfirm,
  title = "Are you sure?",
  message = null,
  confirmLabel = "Confirm",
  cancelLabel = "Cancel",
  tone = "danger",
  loading = false,
  children,
}) {
  const confirmButtonRef = useRef(null);

  const handleConfirm = async () => {
    if (loading) return;
    if (onConfirm) await onConfirm();
  };

  const toneClasses =
    tone === "danger"
      ? "bg-restro-bg-red text-white hover:bg-red-600"
      : tone === "warning"
        ? "bg-amber-500 text-white hover:bg-amber-600"
        : "bg-restro-green text-white hover:bg-restro-green-button-hover";

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="sm"
      title={null}
      showCloseButton={false}
      bodyClassName="pt-6"
      footer={
        <>
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl border border-restro-border-green bg-background px-4 py-2 text-sm font-semibold text-restro-text transition hover:bg-restro-button-hover focus:outline-none focus-visible:ring-2 focus-visible:ring-restro-green"
          >
            {cancelLabel}
          </button>
          <button
            ref={confirmButtonRef}
            type="button"
            onClick={handleConfirm}
            disabled={loading}
            className={clsx(
              "inline-flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-semibold text-white transition active:scale-95 motion-reduce:active:scale-100 motion-reduce:transition-none disabled:opacity-60",
              toneClasses
            )}
          >
            {loading ? <IconLoader2 className="animate-spin" size={16} stroke={iconStroke} /> : null}
            {confirmLabel}
          </button>
        </>
      }
    >
      <div className="flex flex-col items-center gap-3 text-center">
        <span
          className={clsx(
            "flex h-14 w-14 items-center justify-center rounded-full",
            tone === "danger"
              ? "bg-red-50 text-red-500 dark:bg-red-950/30"
              : tone === "warning"
                ? "bg-amber-50 text-amber-500 dark:bg-amber-950/30"
                : "bg-restro-green-10 text-restro-green"
          )}
        >
          <IconAlertTriangle size={28} stroke={iconStroke} />
        </span>
        <h2 className="text-lg font-bold text-foreground">{title}</h2>
        {message ? <p className="text-sm text-restro-text">{message}</p> : null}
        {children}
      </div>
    </Modal>
  );
}

export { Modal };
