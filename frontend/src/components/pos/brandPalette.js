import { useEffect, useMemo } from "react";
import { useBranding } from "../../views/features/channels/api";

/**
 * The brand palette as CSS variables (18.7).
 *
 * The derived palette of the tenant (primary / secondary / accent / surface /
 * text / on-primary, all contrast-checked server side) is written to the
 * document root as `--brand-*` variables, so the POS header, the kiosk and the
 * takeaway board can all pick the brand up without prop drilling:
 *
 * ```css
 * .some-header { background: var(--brand-surface, #ffffff); }
 * ```
 *
 * @returns {object|null} the derived palette, when the tenant has one
 */

/**
 * Write a palette to the CSS variables of `element`.
 *
 * @param {object|null} palette
 * @param {HTMLElement} [element]
 */
export function applyPaletteToCssVars(palette, element = typeof document !== "undefined" ? document.documentElement : null) {
  if (!palette || !element) return;
  const map = {
    primary: "--brand-primary",
    primary_action: "--brand-primary-action",
    primary_dark: "--brand-primary-dark",
    primary_light: "--brand-primary-light",
    secondary: "--brand-secondary",
    accent: "--brand-accent",
    on_accent: "--brand-on-accent",
    surface: "--brand-surface",
    surface_alt: "--brand-surface-alt",
    border: "--brand-border",
    text: "--brand-text",
    text_muted: "--brand-text-muted",
    on_surface: "--brand-on-surface",
    on_primary: "--brand-on-primary",
    focus_ring: "--brand-focus-ring",
  };
  for (const [key, cssVar] of Object.entries(map)) {
    const value = palette[key];
    if (value) element.style.setProperty(cssVar, value);
  }
}

/**
 * The brand palette of the tenant, applied to the document CSS variables.
 *
 * @returns {object|null}
 */
export default function useBrandPaletteVars() {
  const { data } = useBranding();
  const palette = useMemo(() => data?.data?.palette || null, [data]);

  useEffect(() => {
    applyPaletteToCssVars(palette);
  }, [palette]);

  return palette;
}
