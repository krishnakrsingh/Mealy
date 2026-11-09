/**
 * ESC/POS renderer.
 *
 * Builds raw ESC/POS byte buffers for receipt / KOT documents.
 * Pure module: no database, no filesystem, no network. Every byte emitted here
 * is deterministic so it can be asserted in unit tests.
 *
 * Command reference (subset implemented):
 *   ESC @            0x1B 0x40          initialise printer
 *   ESC E n          0x1B 0x45 n        bold on (n=1) / off (n=0)
 *   ESC - n          0x1B 0x2D n        underline on (n=1) / off (n=0)
 *   ESC a n          0x1B 0x61 n        align left(0) centre(1) right(2)
 *   ESC t n          0x1B 0x74 n        select code page
 *   ESC 3 n          0x1B 0x33 n        line spacing (dots)
 *   ESC d n          0x1B 0x64 n        feed n lines
 *   ESC p m t1 t2    0x1B 0x70 ...     drawer pulse
 *   ESC * m nL nH    0x1B 0x2A ...     STAR / TSP100 raster bit image
 *   GS  ! n          0x1D 0x21 n        character size (double height/width)
 *   GS  v 0          0x1D 0x76 0x00 ... ESC/POS raster bit image
 *   GS  V m          0x1D 0x56 m        cut: m=0 full, m=1 partial
 */

const ESC = 0x1b;
const GS = 0x1d;
const LF = 0x0a;

/** ESC/POS code page numbers. `utf8` uses 255 which is device specific. */
const CODE_PAGES = {
  cp437: 0,
  cp850: 2,
  utf8: 255,
};

/** Characters per line for the supported paper widths. */
const PAPER_WIDTHS = {
  58: 32,
  80: 42,
};

/**
 * CP437 high range (0x80-0xFF). The low range is plain ASCII.
 * Verified against the IBM PC / OEM 437 character set.
 */
const CP437_HIGH =
  "ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜ¢£¥₧ƒ" +
  "áíóúñÑªº¿⌐¬½¼¡«»░▒▓│┤╡╢╖╕╣║╗╝╜╛┐" +
  "└┴┬├─┼╞╟╚╔╩╦╠═╬╧╨╤╥╙╘╒╓╫╪┘┌█▄▌▐▀" +
  "αßΓπΣσµτΦΘΩδ∞φε∩≡±≥≤⌠⌡÷≈°∙·√ⁿ²■ ";

/**
 * Strip printer command / C0-C1 control characters from user supplied text.
 *
 * User strings (item titles, notes, customer/table names, …) must never reach
 * the printer verbatim: an embedded ESC (0x1B), GS (0x1D), FS (0x1C), NUL,
 * CAN, FF, … byte would be interpreted as a printer command (ESC-POS
 * injection) and could cut paper, change fonts, reposition output or eject
 * the drawer. Only printable characters plus LF survive; TAB becomes a
 * space and CRLF/CR are normalised to LF.
 *
 * @param {*} value
 * @returns {string}
 */
function sanitizePrintText(value) {
  if (value === null || value === undefined) return "";
  return String(value)
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .replace(/\t/g, " ")
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/g, "");
}

/**
 * Pick a safe divider character: the first printable, non-space glyph of the
 * sanitised value, falling back to "-". A multi-byte or command-bearing
 * divider value is never repeated to the line width.
 *
 * @param {*} char
 * @returns {string}
 */
function sanitizeDividerChar(char) {
  const cleaned = sanitizePrintText(char);
  for (const ch of cleaned) {
    if (ch !== " " && ch !== "\n") return ch;
  }
  return "-";
}

/**
 * CP850 differs from CP437 only in 0x80-0x9F; 0xA0-0xFF is identical.
 */
const CP850_LOW_HIGH =
  "ÇüéâäàåçêëèïîìÄÅ" +
  "ÉæÆôöòûùÿÖÜ" +
  "ø£Ø×ƒ";

/**
 * Build the 256 entry code page table: the ASCII low range plus the high
 * range. The table holds UNICODE CODE POINTS (not bytes) because a few code
 * page glyphs live outside Latin-1 (e.g. the CP437 peseta sign U+20A7).
 *
 * @param {string} high characters for 0x80..0xFF (128 chars)
 * @returns {Array<number>}
 */
function buildCodePageTable(high) {
  const table = new Array(256);
  for (let i = 0; i < 128; i += 1) table[i] = i;
  for (let i = 0; i < high.length && i < 128; i += 1) {
    table[0x80 + i] = high.codePointAt(i);
  }
  return table;
}

// CP850 differs from CP437 only in 0x80-0x9F; 0xA0-0xFF is identical.
const CP850_HIGH = CP850_LOW_HIGH + CP437_HIGH.substring(CP850_LOW_HIGH.length);

const CP437_TABLE = buildCodePageTable(CP437_HIGH);
const CP850_TABLE = buildCodePageTable(CP850_HIGH);

/**
 * Reverse lookup: unicode code point -> printer byte.
 */
function buildReverseMap(table) {
  const map = new Map();
  for (let i = 0; i < 256; i += 1) map.set(table[i], i);
  return map;
}

const REVERSE = {
  cp437: buildReverseMap(CP437_TABLE),
  cp850: buildReverseMap(CP850_TABLE),
};

/**
 * Encode text for a printer code page.
 * Unsupported characters degrade to "?" - they are never silently dropped.
 *
 * @param {string} text
 * @param {"cp437"|"cp850"|"utf8"} encoding
 * @returns {Buffer}
 */
function encodeText(text, encoding = "cp437") {
  const value = sanitizePrintText(text);
  if (encoding === "utf8") return Buffer.from(value, "utf8");

  const table = REVERSE[encoding];
  if (!table) return Buffer.from(value, "latin1");

  const out = [];
  for (const ch of value) {
    const code = ch.codePointAt(0);
    if (code < 0x80) {
      out.push(code);
    } else {
      const byte = table.get(code);
      out.push(byte === undefined ? 0x3f : byte);
    }
  }
  return Buffer.from(out);
}

/**
 * Normalise a paper size into a character width.
 * @param {number|string} paperSize 58 or 80 (also accepts 57 -> 58)
 * @param {number} [charWidth] explicit override
 */
function resolveCharWidth(paperSize, charWidth) {
  if (Number.isInteger(charWidth) && charWidth > 0) return charWidth;
  const size = Number(paperSize);
  if (size === 57 || size === 58) return PAPER_WIDTHS[58];
  return PAPER_WIDTHS[80];
}

/**
 * ESC/POS document builder.
 */
class EscposBuilder {
  /**
   * @param {object} [options]
   * @param {number} [options.charWidth=42] characters per line
   * @param {"cp437"|"cp850"|"utf8"} [options.encoding="cp437"]
   * @param {"none"|"partial"|"full"} [options.cut="full"]
   * @param {boolean} [options.bold=false] default bold state
   */
  constructor(options = {}) {
    this.charWidth = resolveCharWidth(options.paperSize, options.charWidth);
    this.encoding = options.encoding || "cp437";
    this.cutType = options.cut || "full";
    this.parts = [];
  }

  /** Append raw bytes. */
  raw(buffer) {
    this.parts.push(Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer));
    return this;
  }

  /** ESC @ - reset the printer to its power-on state. */
  init() {
    return this.raw([ESC, 0x40]);
  }

  /** ESC t n - select code page. */
  codePage(encoding = this.encoding) {
    const page = CODE_PAGES[encoding];
    if (page === undefined) throw new Error(`Unsupported code page: ${encoding}`);
    this.encoding = encoding;
    return this.raw([ESC, 0x74, page]);
  }

  /** ESC E n - bold on/off. */
  bold(on = true) {
    return this.raw([ESC, 0x45, on ? 0x01 : 0x00]);
  }

  /** ESC - n - underline on/off. */
  underline(on = true) {
    return this.raw([ESC, 0x2d, on ? 0x01 : 0x00]);
  }

  /**
   * GS ! n - character size.
   * Double height only -> 0x01, double width only -> 0x10, both -> 0x11.
   */
  doubleHeight(on = true) {
    return this.raw([GS, 0x21, on ? 0x01 : 0x00]);
  }

  /** GS ! n - double width. */
  doubleWidth(on = true) {
    return this.raw([GS, 0x21, on ? 0x10 : 0x00]);
  }

  /** ESC a n - alignment. */
  align(alignment = "left") {
    const map = { left: 0x00, center: 0x01, right: 0x02, centre: 0x01 };
    const value = map[alignment];
    if (value === undefined) throw new Error(`Unsupported alignment: ${alignment}`);
    return this.raw([ESC, 0x61, value]);
  }

  /** ESC 3 n - line spacing in dots (0 = default). */
  lineSpacing(dots = 0) {
    return this.raw([ESC, 0x33, dots & 0xff]);
  }

  /** ESC d n - feed n lines. */
  feed(lines = 1) {
    return this.raw([ESC, 0x64, lines & 0xff]);
  }

  /**
   * GS V m - cut the paper.
   * @param {"none"|"partial"|"full"} mode
   */
  cut(mode = this.cutType) {
    if (mode === "none") return this;
    return this.raw([GS, 0x56, mode === "partial" ? 0x01 : 0x00]);
  }

  /** ESC p m t1 t2 - kick the cash drawer. */
  drawerPulse(m = 0x00, t1 = 0x19, t2 = 0xfa) {
    return this.raw([ESC, 0x70, m, t1, t2]);
  }

  /**
   * Print a text line. Newlines inside the text are honoured.
   * @param {string} text
   */
  text(text) {
    const value = sanitizePrintText(text);
    const bytes = [];
    for (const ch of value) {
      const code = ch.codePointAt(0);
      if (ch === "\n") bytes.push(LF);
      else if (code < 0x80) bytes.push(code);
      else {
        const encoded = encodeText(ch, this.encoding);
        bytes.push(...encoded);
      }
    }
    bytes.push(LF);
    return this.raw(Buffer.from(bytes));
  }

  /** Print a horizontal divider made of `char` repeated to the line width. */
  divider(char = "-") {
    return this.text(sanitizeDividerChar(char).repeat(this.charWidth));
  }

  /**
   * Print a two column row (label left, value right).
   * Falls back to two lines when the content does not fit.
   * @param {string} left
   * @param {string} right
   * @param {object} [opts]
   */
  row(left, right, opts = {}) {
    const l = sanitizePrintText(left ?? "");
    const r = sanitizePrintText(right ?? "");
    const width = this.charWidth;
    if (l.length + r.length + 1 > width) {
      if (l.length > width) {
        this.text(l);
        this.text(r);
        return this;
      }
      this.text(l);
      this.text(r);
      return this;
    }
    const padding = width - l.length - r.length;
    return this.text(l + " ".repeat(Math.max(1, padding)) + r);
  }

  /**
   * STAR / TSP100 raster bit image (ESC * m).
   * @param {Buffer|Uint8Array} data bitmap bytes, 1 bit per pixel, row padded to bytes
   * @param {number} widthBytes bytes per row
   * @param {number} [mode=0] 0 = 24 dot double density, 1 = 24 dot single density
   */
  rasterStar(data, widthBytes, mode = 0) {
    const bytes = Buffer.isBuffer(data) ? data : Buffer.from(data);
    const header = [ESC, 0x2a, mode, widthBytes & 0xff, (widthBytes >> 8) & 0xff];
    return this.raw(Buffer.concat([Buffer.from(header), bytes]));
  }

  /**
   * ESC/POS raster bit image (GS v 0).
   * @param {Buffer|Uint8Array} data
   * @param {number} widthBytes
   * @param {number} heightBytes
   */
  raster(data, widthBytes, heightBytes) {
    const bytes = Buffer.isBuffer(data) ? data : Buffer.from(data);
    const header = [GS, 0x76, 0x30, widthBytes & 0xff, (widthBytes >> 8) & 0xff, heightBytes & 0xff, (heightBytes >> 8) & 0xff];
    return this.raw(Buffer.concat([Buffer.from(header), bytes]));
  }

  /** Finalise into a single buffer. */
  build() {
    return Buffer.concat(this.parts);
  }
}

/**
 * Render a structured print document into ESC/POS bytes.
 *
 * Document model (produced by print_formatter.service.js):
 *   {
 *     blocks: [
 *       { type: "text",  text, align, bold, doubleHeight, underline },
 *       { type: "row",   left, right, align, bold },
 *       { type: "divider", char },
 *       { type: "feed",  lines },
 *       { type: "qr",    payload, size }
 *     ]
 *   }
 *
 * @param {object} document
 * @param {object} [options]
 * @returns {Buffer}
 */
function renderDocument(document, options = {}) {
  const paperSize = Number(options.paperSize || 80);
  const charWidth = resolveCharWidth(paperSize, options.charWidth);
  const encoding = options.encoding || "cp437";
  const cut = options.cut || "full";
  const copies = Math.max(1, Number(options.copies) || 1);

  const builder = new EscposBuilder({ charWidth, encoding, cut });

  builder.init();
  builder.codePage(encoding);
  builder.bold(false);
  builder.underline(false);
  builder.doubleHeight(false);
  builder.doubleWidth(false);
  builder.align("left");

  const blocks = (document && document.blocks) || [];

  for (const block of blocks) {
    if (!block || typeof block !== "object") continue;

    switch (block.type) {
      case "text": {
        if (block.align) builder.align(block.align);
        if (block.bold) builder.bold(true);
        if (block.underline) builder.underline(true);
        if (block.doubleHeight) builder.doubleHeight(true);
        builder.text(block.text ?? "");
        if (block.doubleHeight) builder.doubleHeight(false);
        if (block.underline) builder.underline(false);
        if (block.bold) builder.bold(false);
        break;
      }
      case "row": {
        if (block.align) builder.align(block.align);
        if (block.bold) builder.bold(true);
        builder.row(block.left ?? "", block.right ?? "");
        if (block.bold) builder.bold(false);
        break;
      }
      case "divider":
        builder.divider(block.char || "-");
        break;
      case "feed":
        builder.feed(block.lines || 1);
        break;
      case "space":
        builder.text("");
        break;
      case "qr":
        // QR requires the vendor specific 2D code command; a caller supplied
        // pre-rendered module list is used when present.
        if (Array.isArray(block.modules)) {
          builder.raw(Buffer.from(block.modules));
        }
        break;
      default:
        break;
    }
  }

  builder.feed(options.feedBeforeCut === undefined ? 3 : options.feedBeforeCut);
  builder.cut(cut);

  if (options.drawerPulse) builder.drawerPulse();

  const buffer = builder.build();

  if (copies <= 1) return buffer;

  const parts = [];
  for (let i = 0; i < copies; i += 1) parts.push(buffer);
  return Buffer.concat(parts);
}

/**
 * Compose several structured documents into ONE continuous strip:
 * receipt, then KOT1, then KOTN — a partial cut (GS V 1) between sections and
 * a single full cut (GS V 0) at the very end.
 *
 * @param {Array<object>} documents structured documents (print_formatter output)
 * @param {object} [options] same options as renderDocument; `cut` is forced
 * @returns {Buffer}
 */
function renderStripDocument(documents, options = {}) {
  const docs = (Array.isArray(documents) ? documents : [documents]).filter(Boolean);
  if (!docs.length) return Buffer.alloc(0);

  const feedBeforeCut = options.feedBeforeCut === undefined ? 3 : options.feedBeforeCut;
  const parts = [];

  docs.forEach((document, index) => {
    const isLast = index === docs.length - 1;
    parts.push(
      renderDocument(document, {
        ...options,
        cut: "none",
        copies: 1,
        feedBeforeCut,
      })
    );
    if (isLast) {
      const finalBuilder = new EscposBuilder({
        charWidth: resolveCharWidth(options.paperSize, options.charWidth),
        encoding: options.encoding || "cp437",
      });
      finalBuilder.cut("full");
      parts.push(finalBuilder.build());
    } else {
      const separator = new EscposBuilder({
        charWidth: resolveCharWidth(options.paperSize, options.charWidth),
        encoding: options.encoding || "cp437",
      });
      separator.cut("partial");
      parts.push(separator.build());
    }
  });

  return Buffer.concat(parts);
}

/**
 * Split mode: every document becomes its own printable unit.
 * The first document (the bill) is a full-cut document; each following
 * document (KOT) is a separate partial-cut document.
 *
 * @param {Array<object>} documents
 * @param {object} [options]
 * @param {"full"|"partial"|"none"} [options.firstCut="full"]
 * @param {"full"|"partial"|"none"} [options.restCut="partial"]
 * @returns {Array<Buffer>} one buffer per document
 */
function renderSplitDocuments(documents, options = {}) {
  const docs = (Array.isArray(documents) ? documents : [documents]).filter(Boolean);
  const firstCut = options.firstCut || "full";
  const restCut = options.restCut || "partial";

  return docs.map((document, index) =>
    renderDocument(document, {
      ...options,
      copies: 1,
      cut: index === 0 ? firstCut : restCut,
    })
  );
}

module.exports = {
  ESC,
  GS,
  LF,
  CODE_PAGES,
  PAPER_WIDTHS,
  EscposBuilder,
  encodeText,
  resolveCharWidth,
  renderDocument,
  renderStripDocument,
  renderSplitDocuments,
  buildCodePageTable,
  sanitizePrintText,
  sanitizeDividerChar,
};
