/**
 * Printable QR sheet (backlog 6.10).
 *
 * An A4 print sheet for an outlet: every table gets a 2-up grid cell with its
 * QR code (a data URL), the table name and the menu URL. There is also a
 * per-counter (walk-in) sheet with the store level code. The browser prints
 * the HTML page (the existing pattern); every QR is additionally available as
 * a PNG data URL for the sticker printer.
 *
 * The HTML is built by a pure function (`buildSheetHtml`) with an INJECTED QR
 * renderer, so the payload can be unit tested without a database and without
 * the `qrcode` package. The default renderer uses `qrcode.toDataURL`.
 */

const { query, queryOne } = require("../db/pool");
const { AppError } = require("../utils/errors");
const audit = require("./audit.service");
const events = require("./events.service");

/* -------------------------------------------------------------------------- */
/* QR rendering                                                                */
/* -------------------------------------------------------------------------- */

let qrRenderer = null;

/**
 * The default QR renderer (the `qrcode` package, already a dependency).
 * @param {string} text
 * @returns {Promise<string>} PNG data URL
 */
async function defaultRenderQr(text) {
  if (!qrRenderer) {
    // Lazy require so the module stays loadable in exotic environments.
    const qrcode = require("qrcode");
    qrRenderer = (value) => qrcode.toDataURL(value, { margin: 1, width: 320 });
  }
  return qrRenderer(text);
}

/* -------------------------------------------------------------------------- */
/* Pure builders (unit tested)                                                 */
/* -------------------------------------------------------------------------- */

/**
 * HTML-escape a text node or attribute value.
 * @param {*} value
 * @returns {string}
 */
function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * One cell of the 2-up grid.
 * @param {{title:string, menuUrl:string, dataUrl:string}} card
 * @returns {string}
 */
function buildCardHtml({ title, menuUrl, dataUrl }) {
  return `      <div class="card">
        <div class="card-title">${escapeHtml(title)}</div>
        <img class="qr" src="${escapeHtml(dataUrl)}" alt="QR ${escapeHtml(title)}" />
        <div class="card-url">${escapeHtml(menuUrl)}</div>
        <div class="card-hint">Scan to open the menu & order</div>
      </div>`;
}

/**
 * The A4 print sheet.
 *
 * @param {object} input
 * @param {string} input.title the heading of the sheet
 * @param {string} [input.subtitle]
 * @param {Array<{title:string, menuUrl:string, dataUrl:string}>} input.cards
 * @returns {string} a complete, self-contained printable HTML document
 */
function buildSheetHtml({ title, subtitle = "", cards = [] }) {
  const body = cards.map(buildCardHtml).join("\n");
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${escapeHtml(title)}</title>
<style>
  @page { size: A4 portrait; margin: 12mm; }
  * { box-sizing: border-box; }
  body { font-family: "Segoe UI", Arial, sans-serif; margin: 0; color: #1a2e1a; }
  .sheet-header { text-align: center; margin-bottom: 10mm; }
  .sheet-header h1 { margin: 0 0 4px; font-size: 22pt; }
  .sheet-header p { margin: 0; color: #5a6b5a; font-size: 10pt; }
  .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 10mm; }
  .card { border: 1px solid #d7e0d7; border-radius: 12px; padding: 8mm 6mm; text-align: center; page-break-inside: avoid; }
  .card-title { font-size: 16pt; font-weight: 700; margin-bottom: 4mm; }
  .qr { width: 62mm; height: 62mm; }
  .card-url { font-size: 8pt; color: #5a6b5a; word-break: break-all; margin-top: 3mm; }
  .card-hint { font-size: 9pt; color: #37503a; margin-top: 2mm; }
  @media print { .no-print { display: none; } }
</style>
</head>
<body>
  <div class="sheet-header">
    <h1>${escapeHtml(title)}</h1>
    <p>${escapeHtml(subtitle)}</p>
  </div>
  <div class="grid">
${body}
  </div>
</body>
</html>`;
}

/**
 * Build the menu URL of a table / of the store.
 *
 * The QR menu route is `/qr-menu/<code>` on the frontend; the base URL is the
 * public origin of the deployment.
 *
 * @param {string} baseUrl e.g. "https://app.example.com"
 * @param {string} code the QR token (table token or store code)
 * @returns {string}
 */
function buildMenuUrl(baseUrl, code) {
  const cleanBase = String(baseUrl || "").replace(/\/+$/, "");
  return `${cleanBase}/qr-menu/${encodeURIComponent(String(code || ""))}`;
}

/* -------------------------------------------------------------------------- */
/* Database                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * @param {number} tenantId
 * @param {number} outletId
 */
async function getOutlet(tenantId, outletId) {
  const row = await queryOne(
    `SELECT o.id, o.tenant_id, o.name, o.display_token
       FROM outlets o
       JOIN tenants t ON t.id = o.tenant_id
      WHERE o.id = ? AND o.tenant_id = ? AND o.tenant_id = t.id
      LIMIT 1`,
    [Number(outletId), Number(tenantId)]
  );
  if (!row) throw AppError.notFound("OUTLET_NOT_FOUND", "Outlet not found");
  return row;
}

/**
 * The tables of an outlet (the sheet carries every table that has a QR token).
 * @param {number} tenantId
 * @param {number} outletId
 */
async function listOutletTables(tenantId, outletId) {
  return query(
    `SELECT id, table_title, floor, qr_token
       FROM store_tables
      WHERE tenant_id = ? AND outlet_id = ? AND is_active = 1
      ORDER BY floor, table_title, id`,
    [Number(tenantId), Number(outletId)]
  );
}

/**
 * The store level QR code of a tenant (the walk-in / counter target).
 * @param {number} tenantId
 */
async function getStoreQrCode(tenantId) {
  const row = await queryOne(
    "SELECT unique_qr_code, store_name FROM store_details WHERE tenant_id = ? LIMIT 1",
    [Number(tenantId)]
  );
  if (!row || !row.unique_qr_code) {
    throw AppError.notFound("STORE_QR_NOT_FOUND", "The store QR code is not configured");
  }
  return row;
}

/**
 * Rotate the public display token of an outlet (token board access key).
 * @param {number} tenantId
 * @param {number} outletId
 */
async function rotateDisplayToken(tenantId, outletId) {
  const outlet = await getOutlet(tenantId, outletId);
  const token = `disp_${require("crypto").randomBytes(16).toString("hex")}`;
  await query("UPDATE outlets SET display_token = ? WHERE id = ? AND tenant_id = ?", [
    token,
    Number(outlet.id),
    Number(tenantId),
  ]);
  events.emit("outlet.display_token_rotated", { tenant_id: Number(tenantId), outlet_id: Number(outlet.id) });
  await audit.record(
    {
      action: audit.ACTIONS.SECURITY,
      entity: "outlet",
      entity_id: Number(outlet.id),
      summary: "Outlet display token rotated",
    },
    { tenant_id: Number(tenantId) }
  );
  return { outlet_id: Number(outlet.id), display_token: token };
}

/* -------------------------------------------------------------------------- */
/* The sheets                                                                  */
/* -------------------------------------------------------------------------- */

/**
 * The A4 QR sheet of every table of an outlet.
 *
 * @param {number} tenantId
 * @param {number} outletId
 * @param {{baseUrl:string, renderQr?:Function}} opts the base URL builds the
 *        menu links; `renderQr` is injectable for the tests
 * @returns {Promise<{outlet:object, html:string, cards:object[]}>}
 */
async function buildOutletSheet(tenantId, outletId, opts = {}) {
  const outlet = await getOutlet(tenantId, outletId);
  const renderQr = opts.renderQr || defaultRenderQr;
  const baseUrl = String(opts.baseUrl || "").trim();

  const tables = (await listOutletTables(tenantId, outlet.id)).filter((table) => table.qr_token);
  const cards = [];
  for (const table of tables) {
    const menuUrl = buildMenuUrl(baseUrl, table.qr_token);
    cards.push({
      table_id: Number(table.id),
      title: table.table_title || `Table ${table.id}`,
      floor: table.floor || null,
      menu_url: menuUrl,
      qr_data_url: await renderQr(menuUrl),
    });
  }

  const html = buildSheetHtml({
    title: `${outlet.name} — Table QR sheet`,
    subtitle: "Print this A4 sheet and stick one card on every table. Two cards per row.",
    cards: cards.map((card) => ({
      title: card.title,
      menuUrl: card.menu_url,
      dataUrl: card.qr_data_url,
    })),
  });

  return {
    outlet: { id: Number(outlet.id), name: outlet.name },
    html,
    cards,
  };
}

/**
 * The walk-in sheet: one QR for the counter / storefront (the store level
 * code), plus the outlet display token QR for the token board.
 *
 * @param {number} tenantId
 * @param {number} outletId
 * @param {{baseUrl:string, renderQr?:Function}} opts
 */
async function buildCounterSheet(tenantId, outletId, opts = {}) {
  const outlet = await getOutlet(tenantId, outletId);
  const store = await getStoreQrCode(tenantId);
  const renderQr = opts.renderQr || defaultRenderQr;
  const baseUrl = String(opts.baseUrl || "").trim();

  const menuUrl = buildMenuUrl(baseUrl, store.unique_qr_code);
  const cards = [
    {
      title: "Counter / walk-in menu",
      menu_url: menuUrl,
      qr_data_url: await renderQr(menuUrl),
    },
  ];

  // The token board QR (when the outlet has a display token).
  if (outlet.display_token) {
    const boardUrl = `${baseUrl}/token-board/${outlet.id}?token=${encodeURIComponent(outlet.display_token)}`;
    cards.push({
      title: "Now serving board",
      menu_url: boardUrl,
      qr_data_url: await renderQr(boardUrl),
    });
  }

  const html = buildSheetHtml({
    title: `${outlet.name} — Counter QR sheet`,
    subtitle: "One card for the counter / storefront, one for the token board screen.",
    cards: cards.map((card) => ({
      title: card.title,
      menuUrl: card.menu_url,
      dataUrl: card.qr_data_url,
    })),
  });

  return {
    outlet: { id: Number(outlet.id), name: outlet.name },
    html,
    cards,
  };
}

/**
 * The PNG data URL of a single table (sticker printers).
 * @param {number} tenantId
 * @param {number} outletId
 * @param {number} tableId
 * @param {{baseUrl:string, renderQr?:Function}} opts
 */
async function buildTablePng(tenantId, outletId, tableId, opts = {}) {
  const outlet = await getOutlet(tenantId, outletId);
  const renderQr = opts.renderQr || defaultRenderQr;
  const table = await queryOne(
    `SELECT id, table_title, qr_token FROM store_tables
      WHERE id = ? AND tenant_id = ? AND outlet_id = ? LIMIT 1`,
    [Number(tableId), Number(tenantId), Number(outlet.id)]
  );
  if (!table || !table.qr_token) {
    throw AppError.notFound("TABLE_QR_NOT_FOUND", "This table has no QR token");
  }
  const menuUrl = buildMenuUrl(String(opts.baseUrl || ""), table.qr_token);
  return {
    table_id: Number(table.id),
    title: table.table_title || `Table ${table.id}`,
    menu_url: menuUrl,
    data_url: await renderQr(menuUrl),
  };
}

module.exports = {
  buildSheetHtml,
  buildCardHtml,
  buildMenuUrl,
  escapeHtml,
  buildOutletSheet,
  buildCounterSheet,
  buildTablePng,
  rotateDisplayToken,
  listOutletTables,
  getOutlet,
};
