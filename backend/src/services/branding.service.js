/**
 * Brand colour packs and the palette derived from a primary colour.
 *
 * A "pack" is a named, ready made colour scheme (classic / ocean / forest /
 * cream / ruby / sapphire). A tenant — or one outlet of a tenant — picks a
 * pack and may override its primary colour. Everything else (secondary,
 * accent, surface, text, borders) is DERIVED from that primary so the whole
 * product stays visually consistent.
 *
 * ACCESSIBILITY CONTRACT
 * ----------------------
 * The derived palette always contains a text colour that passes the WCAG
 * AA contrast ratio of 4.5:1 against the surface it is used on, and a
 * button colour whose white label passes 4.5:1. The maths is a real
 * relative-luminance computation (WCAG 2.1), not an approximation.
 */

const { query, queryOne } = require("../db/pool");
const { AppError } = require("../utils/errors");

/** The minimum contrast ratio a body text must reach (WCAG AA). */
const MIN_TEXT_CONTRAST = 4.5;

/**
 * The ready made colour packs.
 * `primary` is the seed of the derived palette.
 */
const COLOUR_PACKS = {
  classic: {
    code: "classic",
    name: "Classic",
    description: "The RestroPro green — a safe, familiar default.",
    primary: "#16a34a",
  },
  ocean: {
    code: "ocean",
    name: "Ocean",
    description: "Deep teal blue for a cool, modern look.",
    primary: "#0369a1",
  },
  forest: {
    code: "forest",
    name: "Forest",
    description: "Dark pine green for a rustic, natural look.",
    primary: "#166534",
  },
  cream: {
    code: "cream",
    name: "Cream",
    description: "Warm amber on a soft cream surface.",
    primary: "#b45309",
  },
  ruby: {
    code: "ruby",
    name: "Ruby",
    description: "Bold crimson for a lively house.",
    primary: "#9f1239",
  },
  sapphire: {
    code: "sapphire",
    name: "Sapphire",
    description: "Ink blue for an upscale, formal house.",
    primary: "#1e3a8a",
  },
};

const DEFAULT_PACK_CODE = "classic";

/* -------------------------------------------------------------------------- */
/* Colour maths                                                                */
/* -------------------------------------------------------------------------- */

/**
 * Normalise a colour to `#rrggbb`. Accepts `#rgb`, `#rrggbb` and the same
 * without the `#`.
 *
 * @param {*} input
 * @returns {string|null} `#rrggbb` or null when the value is not a colour
 */
function normalizeHex(input) {
  if (typeof input !== "string") return null;
  const raw = input.trim().toLowerCase();
  if (!raw) return null;
  const hex = raw.startsWith("#") ? raw.slice(1) : raw;
  if (!/^[0-9a-f]+$/.test(hex)) return null;
  if (hex.length === 3) {
    return `#${hex[0]}${hex[0]}${hex[1]}${hex[1]}${hex[2]}${hex[2]}`;
  }
  if (hex.length === 6) return `#${hex}`;
  return null;
}

/**
 * @param {string} hex
 * @returns {{r:number, g:number, b:number}|null} channels in 0..255
 */
function hexToRgb(hex) {
  const normalized = normalizeHex(hex);
  if (!normalized) return null;
  return {
    r: parseInt(normalized.slice(1, 3), 16),
    g: parseInt(normalized.slice(3, 5), 16),
    b: parseInt(normalized.slice(5, 7), 16),
  };
}

/**
 * @param {{r:number, g:number, b:number}} rgb
 * @returns {string} `#rrggbb`
 */
function rgbToHex(rgb) {
  const channel = (value) =>
    Math.max(0, Math.min(255, Math.round(Number(value) || 0)))
      .toString(16)
      .padStart(2, "0");
  return `#${channel(rgb.r)}${channel(rgb.g)}${channel(rgb.b)}`;
}

/**
 * The WCAG relative luminance of a colour.
 *
 *   L = 0.2126 R + 0.7152 G + 0.0722 B
 * with R, G and B linearised by the sRGB transfer function.
 *
 * @param {string|{r:number,g:number,b:number}} color
 * @returns {number} 0 (black) .. 1 (white)
 */
function relativeLuminance(color) {
  const rgb = typeof color === "string" ? hexToRgb(color) : color;
  if (!rgb) return 0;
  const channel = (value) => {
    const c = Math.max(0, Math.min(255, Number(value) || 0)) / 255;
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * channel(rgb.r) + 0.7152 * channel(rgb.g) + 0.0722 * channel(rgb.b);
}

/**
 * The WCAG contrast ratio between two colours (1 .. 21).
 *
 * @param {string|object} a
 * @param {string|object} b
 * @returns {number}
 */
function contrastRatio(a, b) {
  const l1 = relativeLuminance(a);
  const l2 = relativeLuminance(b);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

/**
 * Mix two colours.
 * @param {string} color
 * @param {string} target
 * @param {number} weight 0 = keep `color`, 1 = become `target`
 * @returns {string}
 */
function mix(color, target, weight) {
  const a = hexToRgb(color);
  const b = hexToRgb(target);
  if (!a || !b) return normalizeHex(color) || "#000000";
  const w = Math.max(0, Math.min(1, Number(weight) || 0));
  return rgbToHex({
    r: a.r + (b.r - a.r) * w,
    g: a.g + (b.g - a.g) * w,
    b: a.b + (b.b - a.b) * w,
  });
}

/**
 * Darken a colour towards black.
 * @param {string} color
 * @param {number} amount 0..1
 * @returns {string}
 */
function shade(color, amount) {
  return mix(color, "#000000", amount);
}

/**
 * Lighten a colour towards white.
 * @param {string} color
 * @param {number} amount 0..1
 * @returns {string}
 */
function tint(color, amount) {
  return mix(color, "#ffffff", amount);
}

/**
 * Rotate the hue of a colour (in degrees).
 * @param {string} color
 * @param {number} degrees
 * @returns {string}
 */
function rotateHue(color, degrees) {
  const rgb = hexToRgb(color);
  if (!rgb) return normalizeHex(color) || "#000000";

  const [r, g, b] = [rgb.r / 255, rgb.g / 255, rgb.b / 255];
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const delta = max - min;
  const lightness = (max + min) / 2;

  let hue = 0;
  let saturation = 0;
  if (delta !== 0) {
    saturation = delta / (1 - Math.abs(2 * lightness - 1));
    if (max === r) hue = 60 * (((g - b) / delta) % 6);
    else if (max === g) hue = 60 * ((b - r) / delta + 2);
    else hue = 60 * ((r - g) / delta + 4);
  }
  if (hue < 0) hue += 360;

  const shifted = (hue + Number(degrees || 0) + 360) % 360;
  const s = Math.max(0, Math.min(1, saturation));
  const l = Math.max(0, Math.min(1, lightness));

  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((shifted / 60) % 2) - 1));
  const m = l - c / 2;

  let rgbOut = [0, 0, 0];
  if (shifted < 60) rgbOut = [c, x, 0];
  else if (shifted < 120) rgbOut = [x, c, 0];
  else if (shifted < 180) rgbOut = [0, c, x];
  else if (shifted < 240) rgbOut = [0, x, c];
  else if (shifted < 300) rgbOut = [x, 0, c];
  else rgbOut = [c, 0, x];

  return rgbToHex({
    r: (rgbOut[0] + m) * 255,
    g: (rgbOut[1] + m) * 255,
    b: (rgbOut[2] + m) * 255,
  });
}

/**
 * Pick the first candidate that reaches `minRatio` against `surface`.
 *
 * Black and white are always candidates, so a solution with a ratio of at
 * least 4.58:1 always exists — no surface can defeat the function.
 *
 * @param {string} surface
 * @param {string[]} candidates
 * @param {number} [minRatio]
 * @returns {{color:string, ratio:number}}
 */
function ensureContrast(surface, candidates = [], minRatio = MIN_TEXT_CONTRAST) {
  const options = [...candidates, "#000000", "#ffffff"]
    .map((candidate) => normalizeHex(candidate))
    .filter(Boolean);

  let best = null;
  for (const candidate of options) {
    const ratio = contrastRatio(candidate, surface);
    if (!best || ratio > best.ratio) best = { color: candidate, ratio };
    if (ratio >= minRatio) return { color: candidate, ratio };
  }
  return best || { color: "#000000", ratio: contrastRatio("#000000", surface) };
}

/**
 * Darken a colour until a white label reaches `minRatio` on it.
 * Used for filled buttons: the brand colour stays visible, the label stays
 * readable.
 *
 * @param {string} color
 * @param {number} [minRatio]
 * @returns {string}
 */
function darkenForWhiteText(color, minRatio = MIN_TEXT_CONTRAST) {
  let current = normalizeHex(color) || "#000000";
  for (let step = 0; step < 20; step += 1) {
    if (contrastRatio("#ffffff", current) >= minRatio) return current;
    current = shade(current, 0.08);
  }
  return current;
}

/* -------------------------------------------------------------------------- */
/* Palette                                                                      */
/* -------------------------------------------------------------------------- */

/**
 * Derive the full palette from a primary colour.
 *
 * @param {string} primary
 * @returns {object} the palette
 */
function derivePalette(primary) {
  const base = normalizeHex(primary) || COLOUR_PACKS[DEFAULT_PACK_CODE].primary;

  const surface = mix(base, "#ffffff", 0.96);
  const surfaceAlt = mix(base, "#ffffff", 0.9);
  const border = mix(base, "#ffffff", 0.8);
  const primaryDark = shade(base, 0.22);
  const primaryLight = tint(base, 0.62);
  const secondary = shade(base, 0.38);
  const accent = rotateHue(base, 165);

  const text = ensureContrast(surface, ["#0f172a", "#111827", "#1f2937", primaryDark]).color;
  const textMuted = ensureContrast(surface, ["#475569", "#4b5563", "#334155", primaryDark]).color;
  const onSurface = ensureContrast(surfaceAlt, ["#0f172a", "#111827", "#1f2937"]).color;
  const onAccent = ensureContrast(accent, ["#ffffff", "#0f172a"]).color;

  const primaryAction = darkenForWhiteText(base);
  const onPrimary = "#ffffff";

  return {
    primary: base,
    primary_action: primaryAction,
    primary_dark: primaryDark,
    primary_light: primaryLight,
    secondary,
    accent,
    on_accent: onAccent,
    surface,
    surface_alt: surfaceAlt,
    border,
    text,
    text_muted: textMuted,
    on_surface: onSurface,
    on_primary: onPrimary,
    focus_ring: base,
  };
}

/**
 * The catalogue of the packs, each with its derived palette.
 * @returns {Array<object>}
 */
function listPacks() {
  return Object.values(COLOUR_PACKS).map((pack) => ({
    ...pack,
    palette: derivePalette(pack.primary),
  }));
}

/**
 * Resolve a pack code (or a custom colour) into a palette.
 *
 * @param {{packCode?:string, customPrimary?:string|null}} input
 * @returns {{pack_code:string, primary:string, palette:object}}
 */
function resolvePalette({ packCode = DEFAULT_PACK_CODE, customPrimary = null } = {}) {
  const code = String(packCode || DEFAULT_PACK_CODE).toLowerCase();
  const pack = COLOUR_PACKS[code] || COLOUR_PACKS[DEFAULT_PACK_CODE];
  const custom = normalizeHex(customPrimary);
  const primary = custom || pack.primary;
  return {
    pack_code: COLOUR_PACKS[code] ? code : DEFAULT_PACK_CODE,
    pack_name: pack.name,
    primary,
    is_custom: Boolean(custom),
    palette: derivePalette(primary),
  };
}

/* -------------------------------------------------------------------------- */
/* Persistence                                                                  */
/* -------------------------------------------------------------------------- */

/**
 * @param {number} tenantId
 * @param {number} [outletId] 0 / undefined = the tenant wide setting
 * @returns {Promise<object|null>}
 */
async function getBrandRowDB(tenantId, outletId = 0) {
  return queryOne(
    "SELECT * FROM brand_settings WHERE tenant_id = ? AND outlet_id = ? LIMIT 1",
    [tenantId, Number(outletId) || 0]
  );
}

/**
 * The effective branding of a tenant (and optionally of one outlet).
 *
 * The outlet row wins over the tenant row; when neither exists the default
 * pack is used.
 *
 * @param {number} tenantId
 * @param {number} [outletId]
 * @returns {Promise<object>}
 */
async function getBrandingDB(tenantId, outletId = 0) {
  const outlet = Number(outletId) || 0;
  let row = null;

  if (outlet) {
    row = await getBrandRowDB(tenantId, outlet);
  }
  if (!row) {
    row = await getBrandRowDB(tenantId, 0);
  }

  const resolved = resolvePalette({
    packCode: row?.pack_code || DEFAULT_PACK_CODE,
    customPrimary: row?.custom_primary || null,
  });

  return {
    pack_code: resolved.pack_code,
    pack_name: resolved.pack_name,
    primary: resolved.primary,
    is_custom: resolved.is_custom,
    logo_url: row?.logo_url || null,
    receipt_theme: row?.receipt_theme || resolved.pack_code,
    outlet_id: outlet,
    scope: row ? (outlet && row.outlet_id === outlet ? "outlet" : "tenant") : "default",
    palette: resolved.palette,
  };
}

/**
 * Create or update the branding of a tenant / outlet.
 *
 * @param {number} tenantId
 * @param {object} data { outlet_id, pack_code, custom_primary, logo_url, receipt_theme }
 * @returns {Promise<object>}
 */
async function upsertBrandingDB(tenantId, data = {}) {
  const outletId = Number(data.outlet_id) || 0;
  const packCode = String(data.pack_code || DEFAULT_PACK_CODE).toLowerCase();

  if (!COLOUR_PACKS[packCode]) {
    throw AppError.badRequest("UNKNOWN_COLOUR_PACK", `Unknown colour pack "${packCode}"`);
  }

  const customPrimary = data.custom_primary ? normalizeHex(data.custom_primary) : null;
  if (data.custom_primary && !customPrimary) {
    throw AppError.badRequest("INVALID_COLOUR", "The custom colour must be a hex colour");
  }

  const receiptTheme = data.receipt_theme ? String(data.receipt_theme) : packCode;

  await query(
    `INSERT INTO brand_settings
       (tenant_id, outlet_id, pack_code, custom_primary, logo_url, receipt_theme, is_active)
     VALUES (?, ?, ?, ?, ?, ?, 1)
     ON DUPLICATE KEY UPDATE
       pack_code = VALUES(pack_code),
       custom_primary = VALUES(custom_primary),
       logo_url = VALUES(logo_url),
       receipt_theme = VALUES(receipt_theme),
       is_active = 1`,
    [tenantId, outletId, packCode, customPrimary, data.logo_url || null, receiptTheme]
  );

  return getBrandingDB(tenantId, outletId);
}

/**
 * Remove the branding override of a tenant / outlet.
 *
 * @param {number} tenantId
 * @param {number} [outletId]
 * @returns {Promise<{deleted:boolean}>}
 */
async function deleteBrandingDB(tenantId, outletId = 0) {
  const result = await query(
    "DELETE FROM brand_settings WHERE tenant_id = ? AND outlet_id = ?",
    [tenantId, Number(outletId) || 0]
  );
  return { deleted: result?.affectedRows > 0 };
}

module.exports = {
  MIN_TEXT_CONTRAST,
  DEFAULT_PACK_CODE,
  COLOUR_PACKS,
  normalizeHex,
  hexToRgb,
  rgbToHex,
  relativeLuminance,
  contrastRatio,
  mix,
  shade,
  tint,
  rotateHue,
  ensureContrast,
  darkenForWhiteText,
  derivePalette,
  listPacks,
  resolvePalette,
  getBrandingDB,
  getBrandRowDB,
  upsertBrandingDB,
  deleteBrandingDB,
};
