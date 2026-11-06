/**
 * Printer configuration.
 *
 * `printer_configs` used to store fields that were never used. It now drives
 * the print pipeline:
 *   - `printer_type`  receipt | kot | label | report
 *   - `station_id`    binds a KOT printer to one kitchen station
 *   - `command_set`   escpos | star | tspl | zpl
 *   - `encoding`      cp437 | cp850 | utf8
 *   - `cut_type`      none | partial | full
 *   - `char_width`    characters per line
 *   - `transport`     tcp | usb | bluetooth | browser | agent
 *
 * Invariants enforced in a transaction:
 *   - at most ONE default receipt printer per tenant
 *   - at most ONE KOT printer per station
 *
 * The legacy exports (getPrinterConfigsDB / addPrinterConfigDB /
 * updatePrinterConfigDB / deletePrinterConfigDB) are kept because the POS
 * module still calls them.
 */

const { AppError } = require("../utils/errors");
const transport = require("./print_transport.service");
const formatter = require("./print_formatter.service");
const escpos = require("./escpos.service");

let _pool = null;
function db() {
  if (!_pool) _pool = require("../db/pool");
  return _pool;
}

const PRINTER_COLUMNS = `
  id, tenant_id, outlet_id, station_id, name, transport, address, paper_size, is_default,
  is_kot_printer, auto_cut, printer_type, command_set, encoding, cut_type, char_width,
  profile, is_active, last_status, last_checked_at, last_printed_at, last_error, notes,
  created_at, updated_at
`;

/**
 * Get all printer configs for a tenant (legacy shape + the new columns).
 */
async function getPrinterConfigsDB(tenantId) {
  const { query } = db();
  const rows = await query(
    `SELECT ${PRINTER_COLUMNS} FROM printer_configs WHERE tenant_id = ? ORDER BY is_default DESC, is_kot_printer DESC, name ASC`,
    [tenantId]
  );
  return rows.map(mapPrinter);
}

/**
 * @param {object} row
 */
function mapPrinter(row) {
  return {
    ...row,
    is_default: Number(row.is_default) ? 1 : 0,
    is_kot_printer: Number(row.is_kot_printer) ? 1 : 0,
    is_active: row.is_active === null || row.is_active === undefined ? 1 : Number(row.is_active) ? 1 : 0,
    auto_cut: Number(row.auto_cut) ? 1 : 0,
    paper_size: Number(row.paper_size) || 80,
    char_width: Number(row.char_width) || 42,
  };
}

/**
 * Fetch one printer.
 */
async function getPrinter(tenantId, printerId) {
  const { queryOne } = db();
  const row = await queryOne(
    `SELECT ${PRINTER_COLUMNS} FROM printer_configs WHERE id = ? AND tenant_id = ?`,
    [printerId, tenantId]
  );
  if (!row) throw AppError.notFound("PRINTER_NOT_FOUND", "Printer not found");
  return mapPrinter(row);
}

/**
 * Legacy create (used by the POS module). Returns the new printer id, like
 * the original implementation did.
 */
async function addPrinterConfigDB(tenantId, printer) {
  const created = await createPrinter(tenantId, {
    name: printer.name,
    transport: printer.transport,
    address: printer.address,
    paper_size: printer.paper_size,
    is_default: printer.is_default,
    is_kot_printer: printer.is_kot_printer,
    auto_cut: printer.auto_cut,
    printer_type: printer.is_kot_printer ? "kot" : "receipt",
  });
  return created.id;
}

/**
 * Create a printer.
 * @param {number} tenantId
 * @param {object} data
 */
async function createPrinter(tenantId, data) {
  const { withTransaction } = db();
  const name = String(data.name || "").trim();
  if (!name) throw AppError.badRequest("PRINTER_NAME_REQUIRED", "Printer name is required");

  const printerType = ["receipt", "kot", "label", "report"].includes(data.printer_type)
    ? data.printer_type
    : data.is_kot_printer
      ? "kot"
      : "receipt";

  return withTransaction(async (conn) => {
    const [existing] = await conn.query(
      `SELECT COUNT(*) AS cnt FROM printer_configs WHERE tenant_id = ?`,
      [tenantId]
    );
    const isFirst = Number(existing[0].cnt) === 0;

    const isDefault = data.is_default || (isFirst && printerType === "receipt") ? 1 : 0;
    const isKotPrinter = printerType === "kot" ? 1 : 0;
    const stationId = data.station_id ? Number(data.station_id) : null;

    if (isDefault) {
      await conn.query(`UPDATE printer_configs SET is_default = 0 WHERE tenant_id = ?`, [tenantId]);
    }
    if (isKotPrinter && stationId) {
      await conn.query(
        `UPDATE printer_configs SET is_kot_printer = 0 WHERE tenant_id = ? AND printer_type = 'kot' AND station_id = ?`,
        [tenantId, stationId]
      );
    }

    const [result] = await conn.query(
      `INSERT INTO printer_configs
         (tenant_id, outlet_id, station_id, name, transport, address, paper_size, is_default,
          is_kot_printer, auto_cut, printer_type, command_set, encoding, cut_type, char_width,
          profile, is_active, notes)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        tenantId,
        data.outlet_id || null,
        stationId,
        name,
        data.transport || "tcp",
        data.address || "",
        Number(data.paper_size) || 80,
        isDefault,
        isKotPrinter,
        data.auto_cut === false ? 0 : 1,
        printerType,
        data.command_set || "escpos",
        data.encoding || "cp437",
        data.cut_type || "full",
        Number(data.char_width) || (Number(data.paper_size) === 58 ? 32 : 42),
        data.profile || null,
        data.is_active === false ? 0 : 1,
        data.notes || null,
      ]
    );

    const [rows] = await conn.query(
      `SELECT ${PRINTER_COLUMNS} FROM printer_configs WHERE id = ? AND tenant_id = ?`,
      [result.insertId, tenantId]
    );
    return mapPrinter(rows[0]);
  });
}

/**
 * Legacy update (used by the POS module).
 */
async function updatePrinterConfigDB(tenantId, printerId, updates) {
  return updatePrinter(tenantId, printerId, updates);
}

/**
 * Update a printer.
 * @param {number} tenantId
 * @param {number} printerId
 * @param {object} updates
 */
async function updatePrinter(tenantId, printerId, updates) {
  const { withTransaction } = db();
  return withTransaction(async (conn) => {
    const [existing] = await conn.query(
      `SELECT id, printer_type, station_id FROM printer_configs WHERE id = ? AND tenant_id = ?`,
      [printerId, tenantId]
    );
    if (!existing.length) throw AppError.notFound("PRINTER_NOT_FOUND", "Printer not found");

    const current = existing[0];
    const printerType =
      updates.printer_type && ["receipt", "kot", "label", "report"].includes(updates.printer_type)
        ? updates.printer_type
        : current.printer_type;
    const stationId =
      updates.station_id === undefined ? current.station_id : updates.station_id ? Number(updates.station_id) : null;

    if (updates.is_default) {
      await conn.query(`UPDATE printer_configs SET is_default = 0 WHERE tenant_id = ?`, [tenantId]);
    }
    if (printerType === "kot" && stationId) {
      await conn.query(
        `UPDATE printer_configs SET is_kot_printer = 0 WHERE tenant_id = ? AND printer_type = 'kot' AND station_id = ? AND id <> ?`,
        [tenantId, stationId, printerId]
      );
    }

    const fields = [];
    const values = [];
    const push = (column, value) => {
      fields.push(`${column} = ?`);
      values.push(value);
    };

    if (updates.name !== undefined) push("name", String(updates.name).trim());
    if (updates.transport !== undefined) push("transport", updates.transport);
    if (updates.address !== undefined) push("address", updates.address || "");
    if (updates.paper_size !== undefined) push("paper_size", Number(updates.paper_size) || 80);
    if (updates.is_default !== undefined) push("is_default", updates.is_default ? 1 : 0);
    if (updates.is_active !== undefined) push("is_active", updates.is_active ? 1 : 0);
    if (updates.auto_cut !== undefined) push("auto_cut", updates.auto_cut ? 1 : 0);
    if (updates.printer_type !== undefined) push("printer_type", printerType);
    if (updates.is_kot_printer !== undefined) push("is_kot_printer", updates.is_kot_printer ? 1 : 0);
    else if (printerType === "kot") push("is_kot_printer", 1);
    if (updates.station_id !== undefined) push("station_id", stationId);
    if (updates.command_set !== undefined) push("command_set", updates.command_set);
    if (updates.encoding !== undefined) push("encoding", updates.encoding);
    if (updates.cut_type !== undefined) push("cut_type", updates.cut_type);
    if (updates.char_width !== undefined) push("char_width", Number(updates.char_width) || 42);
    if (updates.profile !== undefined) push("profile", updates.profile || null);
    if (updates.notes !== undefined) push("notes", updates.notes || null);
    if (updates.outlet_id !== undefined) push("outlet_id", updates.outlet_id || null);

    if (fields.length) {
      values.push(printerId, tenantId);
      await conn.query(
        `UPDATE printer_configs SET ${fields.join(", ")} WHERE id = ? AND tenant_id = ?`,
        values
      );
    }

    const [rows] = await conn.query(
      `SELECT ${PRINTER_COLUMNS} FROM printer_configs WHERE id = ? AND tenant_id = ?`,
      [printerId, tenantId]
    );
    return mapPrinter(rows[0]);
  });
}

/**
 * Legacy delete (used by the POS module).
 */
async function deletePrinterConfigDB(tenantId, printerId) {
  return deletePrinter(tenantId, printerId);
}

/**
 * Delete a printer.
 */
async function deletePrinter(tenantId, printerId) {
  const { query } = db();
  const result = await query(`DELETE FROM printer_configs WHERE id = ? AND tenant_id = ?`, [
    printerId,
    tenantId,
  ]);
  if (!result.affectedRows) throw AppError.notFound("PRINTER_NOT_FOUND", "Printer not found");
  return { id: Number(printerId) };
}

/**
 * Make a printer the default receipt printer.
 */
async function setDefaultPrinter(tenantId, printerId) {
  return updatePrinter(tenantId, printerId, { is_default: true });
}

/**
 * Ask the printer for its status and remember the answer.
 */
async function checkPrinterStatus(tenantId, printerId) {
  const printer = await getPrinter(tenantId, printerId);
  const result = await transport.printerStatus(printer);

  const { query } = db();
  await query(
    `UPDATE printer_configs SET last_status = ?, last_error = ?, last_checked_at = NOW() WHERE id = ? AND tenant_id = ?`,
    [
      result.ok ? "online" : result.status,
      result.ok ? null : result.error || null,
      printerId,
      tenantId,
    ]
  );

  return { printer_id: Number(printerId), transport: printer.transport, ...result };
}

/**
 * Print a test ticket through the printer.
 */
async function testPrint(tenantId, printerId, options = {}) {
  const printer = await getPrinter(tenantId, printerId);

  const document = formatter.formatReceipt(
    {
      store: { name: "RestroPro", address: "Printer test" },
      order: { token_no: "TEST", date: options.date || new Date().toISOString() },
      items: [{ title: "Test print", quantity: 1, price_minor: 0 }],
      total_minor: 0,
    },
    { width: Number(printer.char_width) || 42 }
  );

  const bytes = escpos.renderDocument(document, {
    paperSize: Number(printer.paper_size) || 80,
    charWidth: Number(printer.char_width) || undefined,
    encoding: printer.encoding || "cp437",
    cut: printer.cut_type || "full",
    copies: 1,
  });

  const result = await transport.sendToPrinter({
    transport: printer.transport,
    buffer: bytes,
    printer,
  });

  const { query } = db();
  await query(
    `UPDATE printer_configs SET last_status = ?, last_error = ?, last_checked_at = NOW(), last_printed_at = ? WHERE id = ? AND tenant_id = ?`,
    [
      result.ok ? "printed" : result.status,
      result.ok ? null : result.error || null,
      result.ok ? new Date() : null,
      printerId,
      tenantId,
    ]
  );

  return {
    printer_id: Number(printerId),
    transport: printer.transport,
    bytes: bytes.length,
    document,
    ...result,
  };
}

module.exports = {
  PRINTER_COLUMNS,
  mapPrinter,
  getPrinterConfigsDB,
  getPrinter,
  addPrinterConfigDB,
  createPrinter,
  updatePrinterConfigDB,
  updatePrinter,
  deletePrinterConfigDB,
  deletePrinter,
  setDefaultPrinter,
  checkPrinterStatus,
  testPrint,
};
