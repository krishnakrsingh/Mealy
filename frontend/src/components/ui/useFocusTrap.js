import { useEffect, useRef } from "react";

/**
 * Every element that can receive the keyboard focus inside a container.
 */
const FOCUSABLE_SELECTOR = [
  "a[href]",
  "button:not([disabled])",
  "input:not([disabled]):not([type='hidden'])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  "[tabindex]:not([tabindex='-1'])",
  "[contenteditable='true']",
].join(",");

/**
 * The elements inside `container` that can receive the focus.
 *
 * @param {HTMLElement|null} container
 * @returns {HTMLElement[]}
 */
export function getFocusableElements(container) {
  if (!container) return [];
  return Array.from(container.querySelectorAll(FOCUSABLE_SELECTOR)).filter(
    (element) => element.offsetParent !== null || element === document.activeElement
  );
}

/**
 * Keep the keyboard focus inside a dialog.
 *
 * - the focus moves into the dialog when it opens,
 * - `Tab` and `Shift + Tab` cycle inside the dialog,
 * - `Escape` closes it,
 * - the focus returns to the element that opened it when it closes.
 *
 * @param {import("react").RefObject<HTMLElement>} containerRef
 * @param {boolean} active
 * @param {{onEscape?: () => void, autoFocus?: boolean}} [options]
 */
export default function useFocusTrap(containerRef, active, options = {}) {
  const { autoFocus = true } = options;

  // The callback is kept in a ref, so that a new inline arrow function does
  // not restart the trap (and steal the focus again) on every render.
  const onEscapeRef = useRef(options.onEscape);
  onEscapeRef.current = options.onEscape;

  useEffect(() => {
    if (!active) return undefined;

    const container = containerRef.current;
    if (!container) return undefined;

    const previouslyFocused = document.activeElement;

    if (autoFocus) {
      const focusable = getFocusableElements(container);
      const target = focusable[0] || container;
      // The dialog itself must be focusable when it has no focusable child.
      if (!container.hasAttribute("tabindex")) container.setAttribute("tabindex", "-1");
      window.requestAnimationFrame(() => {
        try {
          target.focus({ preventScroll: true });
        } catch (error) {
          /* some browsers refuse to focus detached elements */
        }
      });
    }

    const onKeyDown = (event) => {
      if (event.key === "Escape") {
        if (onEscapeRef.current) {
          event.stopPropagation();
          onEscapeRef.current();
        }
        return;
      }

      if (event.key !== "Tab") return;

      const focusable = getFocusableElements(container);
      if (focusable.length === 0) {
        event.preventDefault();
        container.focus({ preventScroll: true });
        return;
      }

      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const activeElement = document.activeElement;

      if (event.shiftKey) {
        if (activeElement === first || !container.contains(activeElement)) {
          event.preventDefault();
          last.focus({ preventScroll: true });
        }
        return;
      }

      if (activeElement === last || !container.contains(activeElement)) {
        event.preventDefault();
        first.focus({ preventScroll: true });
      }
    };

    document.addEventListener("keydown", onKeyDown, true);

    return () => {
      document.removeEventListener("keydown", onKeyDown, true);
      if (previouslyFocused && typeof previouslyFocused.focus === "function") {
        try {
          previouslyFocused.focus({ preventScroll: true });
        } catch (error) {
          /* the element may be gone */
        }
      }
    };
  }, [active, containerRef, autoFocus]);
}
