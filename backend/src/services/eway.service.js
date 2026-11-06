/**
 * E-way bill (FEA-07).
 *
 * Document generation + validity computation + validation are the code here.
 * Submission to the real portal is behind an adapter: the mock adapter is
 * always available; the live adapter requires portal credentials
 * (EWB_PORTAL_USERNAME / EWB_PORTAL_PASSWORD / EWB_PORTAL_BASE_URL env) and
 * throws a clear BLOCKED error when they are absent. No live submission is
 * attempted without credentials — that is the documented BLOCKED item.
 *
 * Persistence targets the (future) `eway_bills` table — see schema spec in
 * the module return / PR description:
 *   CREATE TABLE eway_bills (
 *     id BIGINT AUTO_INCREMENT PRIMARY KEY, tenant_id INT NOT NULL,
 *     invoice_id INT NULL, eway_bill_number VARCHAR(32) NULL,
 *     ewb_date DATETIME NULL, valid_upto DATETIME NULL,
 *     transporter VARCHAR(255) NULL, vehicle_number VARCHAR(32) NULL,
 *     distance_km DECIMAL(10,2) NULL, document JSON NULL,
 *     status ENUM('draft','submitted','cancelled') DEFAULT 'draft',
 *     created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
 *     KEY idx_eway_tenant_invoice (tenant_id, invoice_id),
 *     CONSTRAINT eway_tenant_fk FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE CASCADE
 *   );
 */

const { AppError } = require("../utils/errors");
const { isValidGstin, isValidHsn } = require("./gst.service");

let _pool = null;
function pool() {
  if (!_pool) _pool = require("../db/pool");
  return _pool;
}

/* -------------------------------------------------------------------------- */
/* Pure: validity                                                               */
/* -------------------------------------------------------------------------- */

/**
 * E-way bill validity: 1 day per 100 km of distance (road). 0 km still gets
 * 1 day. Returns whole validity days + the expiry date.
 */
function computeEwayValidity({ distanceKm = 0, startDate = null } = {}) {
  const distance = Math.max(0, Number(distanceKm) || 0);
  const validityDays = Math.max(1, Math.ceil(distance / 100));
  const start = startDate ? new Date(startDate) : new Date();
  const validUpto = new Date(start.getTime() + validityDays * 24 * 60 * 60 * 1000);
  return { validityDays, validUpto: validUpto.toISOString(), distanceKm: distance };
}

/* -------------------------------------------------------------------------- */
/* Pure: document generation + validation                                     */
/* -------------------------------------------------------------------------- */

const EWB_TRANSPORT_MODES = Object.freeze(["road", "rail", "air", "ship"]);

function validateEwayBillDoc(doc = {}) {
  const errors = [];
  if (!doc.supply_type || !["O", "I", "S"].includes(String(doc.supply_type))) {
    errors.push({ field: "supply_type", message: "supply_type must be O (outward), I (inward) or S" });
  }
  if (doc.supplier_gstin && !isValidGstin(doc.supplier_gstin)) {
    errors.push({ field: "supplier_gstin", message: "supplier_gstin must be a valid GSTIN" });
  }
  if (doc.recipient_gstin && !isValidGstin(doc.recipient_gstin)) {
    errors.push({ field: "recipient_gstin", message: "recipient_gstin must be a valid GSTIN" });
  }
  if (!doc.document_number) errors.push({ field: "document_number", message: "document_number is required" });
  if (!doc.document_date) errors.push({ field: "document_date", message: "document_date is required" });
  if (!doc.transport_mode || !EWB_TRANSPORT_MODES.includes(String(doc.transport_mode))) {
    errors.push({ field: "transport_mode", message: "transport_mode must be road|rail|air|ship" });
  }
  if (!Array.isArray(doc.items) || doc.items.length === 0) {
    errors.push({ field: "items", message: "items must be a non-empty array" });
  } else {
    doc.items.forEach((item, i) => {
      if (item.hsn_code && !isValidHsn(item.hsn_code)) {
        errors.push({ field: `items[${i}].hsn_code`, message: "HSN must be 6 or 8 digits" });
      }
      if (!item.hsn_code) errors.push({ field: `items[${i}].hsn_code`, message: "HSN is required" });
      if (!(Number(item.quantity) > 0)) errors.push({ field: `items[${i}].quantity`, message: "quantity must be > 0" });
      if (!(Number(item.taxable_minor) >= 0)) errors.push({ field: `items[${i}].taxable_minor`, message: "taxable_minor must be >= 0" });
    });
  }
  const validity = computeEwayValidity({ distanceKm: doc.distance_km ?? 0, startDate: doc.ewb_date ?? undefined });
  return { valid: errors.length === 0, errors, validity };
}

/**
 * Build the portal-shaped e-way bill document from an invoice payload.
 * Money stays in minor units on the generated document.
 */
function generateEwayBillDocument(payload = {}) {
  const {
    invoice = {},
    supplier = {},
    recipient = {},
    items = [],
    transporter = null,
    vehicle = null,
    distance_km = 0,
    transport_mode = "road",
    startDate = null,
  } = payload || {};
  const validity = computeEwayValidity({ distanceKm: distance_km, startDate });
  const itemRows = (Array.isArray(items) && items.length ? items : invoice.items || []).map((it) => ({
    hsn_code: it.hsn_code ?? null,
    description: it.description ?? it.title ?? null,
    quantity: Number(it.quantity) || 0,
    uqc: it.uqc || "NOS",
    taxable_minor: Math.round(Number(it.taxable_minor ?? it.amount_minor ?? it.line_total_minor) || 0),
    cgst_minor: Math.round(Number(it.cgst_minor) || 0),
    sgst_minor: Math.round(Number(it.sgst_minor) || 0),
    igst_minor: Math.round(Number(it.igst_minor) || 0),
    cess_minor: Math.round(Number(it.cess_minor) || 0),
    total_minor: Math.round(Number(it.total_minor) || 0),
  }));

  return {
    supply_type: "O",
    document_number: invoice.bill_number || invoice.number || null,
    document_date: invoice.business_date || invoice.created_at || invoice.date || null,
    supplier_gstin: supplier.gstin || invoice.gstin || null,
    supplier_name: supplier.name || null,
    recipient_gstin: recipient.gstin || recipient.customer_gstin || invoice.customer_gstin || null,
    recipient_name: recipient.name || invoice.customer_name || null,
    transport_mode,
    transporter: transporter?.name || null,
    transporter_gstin: transporter?.gstin || null,
    vehicle_number: vehicle?.vehicle_number || vehicle?.vehicleNumber || null,
    distance_km: Number(distance_km) || 0,
    eway_bill_number: null,
    ewb_date: startDate || new Date().toISOString(),
    valid_upto: validity.validUpto,
    validity_days: validity.validityDays,
    items: itemRows,
    taxable_minor: itemRows.reduce((a, r) => a + r.taxable_minor, 0),
    total_minor: itemRows.reduce((a, r) => a + r.total_minor, 0),
  };
}

/* -------------------------------------------------------------------------- */
/* Adapters                                                                     */
/* -------------------------------------------------------------------------- */

function createMockEwayAdapter() {
  return {
    name: "mock",
    async createEwayBill(doc) {
      const validation = validateEwayBillDoc(doc);
      if (!validation.valid) {
        throw AppError.badRequest("EWB_INVALID_DOCUMENT", "E-way bill document failed validation", { errors: validation.errors });
      }
      // Deterministic fake portal number for tests: EWB + 12 digits from doc number hash
      let hash = 0;
      for (const ch of String(doc.document_number || "0")) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
      doc.eway_bill_number = `EWB${String(hash % 1e12).padStart(12, "0")}`;
      return { eway_bill_number: doc.eway_bill_number, status: "generated (mock)", document: doc };
    },
    async cancelEwayBill() {
      return { status: "cancelled (mock)" };
    },
  };
}

function createLiveEwayAdapter(config = {}) {
  const baseUrl = config.baseUrl || process.env.EWB_PORTAL_BASE_URL;
  const username = config.username || process.env.EWB_PORTAL_USERNAME;
  const password = config.password || process.env.EWB_PORTAL_PASSWORD;
  if (!baseUrl || !username || !password) {
    throw AppError.badRequest("EWB_PORTAL_NOT_CONFIGURED", "E-way bill portal credentials (EWB_PORTAL_BASE_URL / EWB_PORTAL_USERNAME / EWB_PORTAL_PASSWORD) are not configured");
  }
  // Live submission is unreachable without the portal spec + credentials.
  // The http call would go here with signed headers; until then submission is BLOCKED.
  return {
    name: "live",
    baseUrl,
    async createEwayBill() {
      throw AppError.badRequest("EWB_LIVE_BLOCKED", "Live e-way bill submission requires portal credentials and the portal signing spec — use the mock adapter for now");
    },
    async cancelEwayBill() {
      throw AppError.badRequest("EWB_LIVE_BLOCKED", "Live e-way bill cancellation is BLOCKED without portal credentials");
    },
  };
}

function createEwayAdapter(config = {}) {
  const provider = config.provider || process.env.EWB_PROVIDER || "mock";
  if (provider === "live") return createLiveEwayAdapter(config);
  return createMockEwayAdapter();
}

/* -------------------------------------------------------------------------- */
/* DB (best-effort until the eway_bills migration lands)                        */
/* -------------------------------------------------------------------------- */

exports.saveEwayBillDB = async (tenantId, payload = {}) => {
  const { queryOne, query } = pool();
  const doc = payload.document || payload;
  const validation = validateEwayBillDoc(doc);
  if (!validation.valid) {
    throw AppError.badRequest("EWB_INVALID_DOCUMENT", "E-way bill document failed validation", { errors: validation.errors });
  }
  try {
    const result = await query(
      `INSERT INTO eway_bills (tenant_id, invoice_id, eway_bill_number, ewb_date, valid_upto, transporter, vehicle_number, distance_km, document, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'draft')`,
      [
        tenantId,
        payload.invoice_id || null,
        doc.eway_bill_number || null,
        doc.ewb_date ? new Date(doc.ewb_date) : null,
        doc.valid_upto ? new Date(doc.valid_upto) : null,
        doc.transporter || null,
        doc.vehicle_number || null,
        doc.distance_km || 0,
        JSON.stringify(doc),
      ]
    );
    return { id: result.insertId, persisted: true, document: doc };
  } catch (error) {
    if (/no such table|ER_NO_SUCH_TABLE|1146/i.test(`${error.code} ${error.message}`)) {
      return { id: null, persisted: false, document: doc };
    }
    throw error;
  }
};

exports.listEwayBillsDB = async (tenantId) => {
  const { query } = pool();
  try {
    return await query(`SELECT * FROM eway_bills WHERE tenant_id = ? ORDER BY id DESC LIMIT 200`, [tenantId]);
  } catch (error) {
    if (/no such table|ER_NO_SUCH_TABLE|1146/i.test(`${error.code} ${error.message}`)) return [];
    throw error;
  }
};

exports.computeEwayValidity = computeEwayValidity;
exports.validateEwayBillDoc = validateEwayBillDoc;
exports.generateEwayBillDocument = generateEwayBillDocument;
exports.createMockEwayAdapter = createMockEwayAdapter;
exports.createLiveEwayAdapter = createLiveEwayAdapter;
exports.createEwayAdapter = createEwayAdapter;
exports.EWB_TRANSPORT_MODES = EWB_TRANSPORT_MODES;
