/**
 * Staff contracts (feature 4.19).
 *
 * `staff_contracts` carry the live state; every change writes a NEW immutable
 * `staff_contract_versions` row (never overwrite). Signed documents are
 * uploaded and downloaded as base64 blobs. Templates live per tenant with a
 * `{{placeholder}}` merge and a preset library by country.
 */

const { AppError } = require("../utils/errors");

let _pool = null;
function pool() {
  if (!_pool) _pool = require("../db/pool");
  return _pool;
}

let _audit = null;
function audit() {
  if (!_audit) _audit = require("./audit.service");
  return _audit;
}

let _events = null;
function events() {
  if (!_events) _events = require("./events.service");
  return _events;
}

let _fileManager = null;
function fileManager() {
  /* lazy (same reason as pool/audit/events): avoid load-order coupling */
  if (!_fileManager) _fileManager = require("./file_manager.service");
  return _fileManager;
}

/* ========================================================================== */
/* Pure helpers                                                               */
/* ========================================================================== */

/** HTML-escape a value (escape-safe print view). */
const HTML_ENTITIES = Object.freeze({
  "&": "&" + "amp;",
  "<": "&" + "lt;",
  ">": "&" + "gt;",
  '"': "&" + "quot;",
  "'": "&" + "#39;",
});

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (ch) => HTML_ENTITIES[ch]);
}

/**
 * Merge `{{placeholder}}` tokens with values. Unknown tokens are left intact
 * (so a print preview shows what is still missing); values are HTML-escaped.
 *
 * @param {string} body
 * @param {object} values
 * @param {object} [options] { escape: true }
 */
function mergeTemplate(body, values = {}, options = {}) {
  const { escape = true } = options;
  const value = (name) => {
    const raw = values[name];
    if (raw === undefined || raw === null) return null;
    return escape ? escapeHtml(raw) : String(raw);
  };
  return String(body || "").replace(/\{\{\s*([a-zA-Z0-9_.]+)\s*\}\}/g, (match, name) => {
    const replacement = value(name);
    return replacement === null ? match : replacement;
  });
}

/**
 * Render a print-ready HTML contract. The template body is merged first with
 * escaping ON, then embedded into the page shell raw (the body is already
 * safe). Line breaks in the body become paragraphs.
 *
 * @param {object} contract
 * @param {object} template { name, body }
 * @param {object} values placeholders { employee_name, ... }
 */
function renderContractHtml(contract, template, values = {}) {
  const merged = mergeTemplate(template?.body || "", values, { escape: true });
  const paragraphs = merged
    .split(/\n{2,}/)
    .map((p) => `<p>${p.replace(/\n/g, "<br />")}</p>`)
    .join("\n");
  const title = escapeHtml(template?.name || contract?.kind || "Contract");
  const meta = escapeHtml(
    [
      contract?.employee_name,
      contract?.start_date ? `from ${contract.start_date}` : null,
      contract?.version != null ? `version ${contract.version}` : null,
    ]
      .filter(Boolean)
      .join(" — ")
  );
  return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8" />
<title>${title}</title>
<style>
  body { font-family: Georgia, 'Times New Roman', serif; margin: 48px auto; max-width: 720px; color: #111; line-height: 1.6; }
  h1 { font-size: 20px; border-bottom: 2px solid #111; padding-bottom: 8px; }
  .meta { color: #555; font-size: 13px; margin-bottom: 32px; }
  .signature { margin-top: 64px; display: flex; gap: 48px; }
  .signature div { flex: 1; border-top: 1px solid #111; padding-top: 6px; font-size: 13px; }
  @media print { body { margin: 12mm; } }
</style>
</head>
<body>
<h1>${title}</h1>
<div class="meta">${meta}</div>
${paragraphs}
<div class="signature">
  <div>Employee signature & date</div>
  <div>Employer signature & date</div>
</div>
</body>
</html>`;
}

/**
 * Preset contract templates by country. Minimal, jurisdiction-neutral bodies
 * with the standard placeholder set.
 */
const PRESET_PLACEHOLDERS = Object.freeze([
  "company_name",
  "employee_name",
  "employee_code",
  "designation",
  "department",
  "employment_type",
  "start_date",
  "end_date",
  "salary",
  "payment_structure",
  "working_hours",
  "probation_months",
  "notice_period_days",
  "leave_days",
  "city",
  "today",
]);

const PRESET_TEMPLATES = Object.freeze({
  IN: [
    {
      name: "Employment Contract (India)",
      country: "IN",
      body: `EMPLOYMENT CONTRACT

This employment contract is made between {{company_name}} ("the Company") and {{employee_name}} (Employee Code {{employee_code}}) on {{today}}.

1. POSITION. The Employee is engaged as {{designation}} in the {{department}} department, on a {{employment_type}} basis.

2. TERM. Employment begins on {{start_date}}{{end_date}} and is subject to a probation period of {{probation_months}} months.

3. REMUNERATION. The Employee will be paid {{salary}} per month via {{payment_structure}}.

4. WORKING HOURS. Working hours are {{working_hours}} per week, with {{leave_days}} days of paid leave per year.

5. NOTICE. Either party may end this contract with {{notice_period_days}} days of written notice.

Signed for and on behalf of {{company_name}}, {{city}}.`,
    },
  ],
  US: [
    {
      name: "At-Will Employment Agreement (US)",
      country: "US",
      body: `AT-WILL EMPLOYMENT AGREEMENT

This agreement is between {{company_name}} and {{employee_name}} ({{employee_code}}), effective {{start_date}}{{end_date}}.

1. POSITION. {{designation}}, {{department}}, {{employment_type}}.

2. COMPENSATION. {{salary}} per period, paid through {{payment_structure}}.

3. AT-WILL. Employment is at will; either party may terminate at any time with {{notice_period_days}} days notice.

4. HOURS & LEAVE. Standard schedule {{working_hours}}; {{leave_days}} days paid time off.

Signed in {{city}} on {{today}}.`,
    },
  ],
  AE: [
    {
      name: "Employment Contract (UAE)",
      country: "AE",
      body: `EMPLOYMENT CONTRACT

Employer: {{company_name}}. Employee: {{employee_name}} ({{employee_code}}).

1. JOB TITLE. {{designation}}, {{department}} — {{employment_type}} contract starting {{start_date}}{{end_date}}.

2. WAGES. A monthly salary of {{salary}} payable by {{payment_structure}}.

3. WORKING HOURS. {{working_hours}} per week; annual leave {{leave_days}} days.

4. TERMINATION. Notice period of {{notice_period_days}} days as per UAE Labour Law.

Executed in {{city}} on {{today}}.`,
    },
  ],
});

function presetTemplatesFor(country) {
  const code = String(country || "").toUpperCase();
  if (PRESET_TEMPLATES[code]) return PRESET_TEMPLATES[code];
  return PRESET_TEMPLATES.IN;
}

/* ========================================================================== */
/* Contracts + versions                                                       */
/* ========================================================================== */

function contractSnapshot(row) {
  return {
    employee_id: row.employee_id,
    kind: row.kind,
    status: row.status,
    payment_structure: row.payment_structure ?? null,
    salary: row.salary,
    start_date: row.start_date ?? null,
    end_date: row.end_date ?? null,
    notes: row.notes ?? null,
    current_version: row.current_version,
  };
}

exports.listContractsDB = async (tenantId, filters = {}) => {
  const { query } = pool();
  const where = ["c.tenant_id = ?"];
  const params = [tenantId];
  if (filters.employee_id) {
    where.push("c.employee_id = ?");
    params.push(Number(filters.employee_id));
  }
  if (filters.status) {
    where.push("c.status = ?");
    params.push(filters.status);
  }
  return query(
    `SELECT c.*, e.full_name AS employee_name, e.employee_code, e.designation,
            (SELECT COUNT(*) FROM staff_contract_documents d
              WHERE d.contract_id = c.id AND d.tenant_id = c.tenant_id) AS document_count
       FROM staff_contracts c
       JOIN employees e ON e.id = c.employee_id AND e.tenant_id = c.tenant_id
      WHERE ${where.join(" AND ")}
      ORDER BY c.id DESC LIMIT 300`,
    params
  );
};

exports.getContractDB = async (tenantId, contractId) => {
  const { queryOne, query } = pool();
  const row = await queryOne(
    `SELECT c.*, e.full_name AS employee_name, e.employee_code, e.designation,
            d.name AS department_name
       FROM staff_contracts c
       JOIN employees e ON e.id = c.employee_id AND e.tenant_id = c.tenant_id
       LEFT JOIN departments d ON d.id = e.department_id AND d.tenant_id = c.tenant_id
      WHERE c.id = ? AND c.tenant_id = ?`,
    [contractId, tenantId]
  );
  if (!row) throw AppError.notFound("CONTRACT_NOT_FOUND", "Contract not found");
  const versions = await query(
    `SELECT id, contract_id, version, changed_by, created_at, snapshot
       FROM staff_contract_versions WHERE contract_id = ? AND tenant_id = ? ORDER BY version ASC`,
    [contractId, tenantId]
  );
  const documents = await query(
    `SELECT id, contract_id, version_id, file_name, mime_type, file_size, uploaded_by, uploaded_at
       FROM staff_contract_documents WHERE contract_id = ? AND tenant_id = ? ORDER BY id ASC`,
    [contractId, tenantId]
  );
  return { ...row, versions, documents };
};

/**
 * Create a contract (version 1 snapshot is written in the same transaction).
 */
exports.createContractDB = async (tenantId, payload = {}, username = null) => {
  const { withTransaction, queryOne } = pool();
  const {
    employee_id = null,
    kind = "employment",
    status = "draft",
    payment_structure = null,
    salary = 0,
    start_date = null,
    end_date = null,
    notes = null,
  } = payload;

  if (!employee_id) throw AppError.badRequest("VALIDATION_ERROR", "employee_id is required");

  return withTransaction(async (conn) => {
    const [employeeRows] = await conn.query(
      `SELECT id FROM employees WHERE id = ? AND tenant_id = ?`,
      [employee_id, tenantId]
    );
    if (!employeeRows.length) throw AppError.notFound("EMPLOYEE_NOT_FOUND", "Employee not found");

    const [ins] = await conn.query(
      `INSERT INTO staff_contracts
         (tenant_id, employee_id, kind, status, payment_structure, salary, start_date, end_date,
          notes, current_version, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`,
      [tenantId, employee_id, kind, status, payment_structure, Number(salary) || 0, start_date, end_date, notes, username]
    );
    const contractId = ins.insertId;

    const [rows] = await conn.query(`SELECT * FROM staff_contracts WHERE id = ?`, [contractId]);
    await conn.query(
      `INSERT INTO staff_contract_versions (tenant_id, contract_id, version, snapshot, changed_by)
       VALUES (?, ?, 1, ?, ?)`,
      [tenantId, contractId, JSON.stringify(contractSnapshot(rows[0])), username]
    );

    events().emit("contract.created", { tenant_id: tenantId, contract_id: contractId });
    return rows[0];
  });
};

/**
 * Change a contract. The change NEVER overwrites history: a new immutable
 * version row is appended and the contract points at it.
 */
exports.updateContractDB = async (tenantId, contractId, payload = {}, username = null) => {
  const { withTransaction, queryOne } = pool();
  const allowed = ["kind", "status", "payment_structure", "salary", "start_date", "end_date", "notes"];

  const result = await withTransaction(async (conn) => {
    const [rows] = await conn.query(
      `SELECT * FROM staff_contracts WHERE id = ? AND tenant_id = ? FOR UPDATE`,
      [contractId, tenantId]
    );
    const existing = rows[0];
    if (!existing) throw AppError.notFound("CONTRACT_NOT_FOUND", "Contract not found");

    const nextVersion = Number(existing.current_version || 1) + 1;
    const sets = ["current_version = ?"];
    const params = [nextVersion];
    for (const key of allowed) {
      if (payload[key] !== undefined) {
        sets.push(`${key} = ?`);
        params.push(payload[key]);
      }
    }
    await conn.query(
      `UPDATE staff_contracts SET ${sets.join(", ")} WHERE id = ? AND tenant_id = ?`,
      [...params, contractId, tenantId]
    );

    const [updatedRows] = await conn.query(`SELECT * FROM staff_contracts WHERE id = ?`, [contractId]);
    const snapshot = contractSnapshot(updatedRows[0]);
    /* immutable history: INSERT only — a version number is never reused */
    await conn.query(
      `INSERT INTO staff_contract_versions (tenant_id, contract_id, version, snapshot, changed_by)
       VALUES (?, ?, ?, ?, ?)`,
      [tenantId, contractId, nextVersion, JSON.stringify(snapshot), username]
    );

    return { contract: updatedRows[0], version: nextVersion, snapshot };
  });

  try {
    await audit().record(
      {
        action: audit().ACTIONS.UPDATE,
        entity: "staff_contract",
        entity_id: contractId,
        summary: `Contract #${contractId} changed — version ${result.version} created (history immutable)`,
        after: result.snapshot,
      },
      { tenant_id: tenantId, username }
    );
  } catch (e) {
    /* audit must not break the operation */
  }

  events().emit("contract.version_created", {
    tenant_id: tenantId,
    contract_id: contractId,
    version: result.version,
  });

  return result;
};

/* ========================================================================== */
/* Documents                                                                  */
/* ========================================================================== */

const MAX_DOCUMENT_BYTES = 10 * 1024 * 1024;

exports.uploadDocumentDB = async (tenantId, contractId, payload = {}, username = null) => {
  const { withTransaction, queryOne } = pool();
  const { file_name = null, mime_type = "application/pdf", file_data = null, version_id = null } = payload;

  if (!file_data) throw AppError.badRequest("VALIDATION_ERROR", "file_data (base64) is required");
  const base64 = String(file_data).replace(/^data:[^;]+;base64,/, "");
  /* the declared MIME is never trusted on its own: decode the bytes and
     sniff the magic numbers (file_manager.service). A "PDF" that is really
     HTML/script must be rejected before it is stored and later served
     inline from the download endpoint. */
  const buffer = Buffer.from(base64, "base64");
  const size = buffer.length;
  if (size === 0) throw AppError.badRequest("VALIDATION_ERROR", "file_data (base64) is required");
  if (size > MAX_DOCUMENT_BYTES) {
    throw AppError.badRequest("FILE_TOO_LARGE", "The signed document is larger than 10 MB");
  }

  const sniffed = fileManager().sniffMime(buffer);
  if (sniffed !== "application/pdf") {
    throw AppError.badRequest(
      "INVALID_FILE_TYPE",
      "The signed contract must be a PDF (content must start with %PDF-)"
    );
  }
  /* known-signature mismatch (e.g. PDF bytes declared as image/png) */
  fileManager().assertMimeMatchesSniff(buffer, mime_type);

  const contract = await queryOne(
    `SELECT id FROM staff_contracts WHERE id = ? AND tenant_id = ?`,
    [contractId, tenantId]
  );
  if (!contract) throw AppError.notFound("CONTRACT_NOT_FOUND", "Contract not found");

  /* store the validated (canonical) type rather than the untrusted claim */
  return withTransaction(async (conn) => {
    const [ins] = await conn.query(
      `INSERT INTO staff_contract_documents
         (tenant_id, contract_id, version_id, file_name, mime_type, file_size, file_data, uploaded_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        tenantId, contractId, version_id, file_name || "signed-contract.pdf", sniffed,
        size, base64, username,
      ]
    );
    const [rows] = await conn.query(
      `SELECT id, contract_id, version_id, file_name, mime_type, file_size, uploaded_by, uploaded_at
         FROM staff_contract_documents WHERE id = ?`,
      [ins.insertId]
    );
    return rows[0];
  });
};

exports.downloadDocumentDB = async (tenantId, documentId) => {
  const { queryOne } = pool();
  const row = await queryOne(
    `SELECT id, contract_id, file_name, mime_type, file_data FROM staff_contract_documents
      WHERE id = ? AND tenant_id = ?`,
    [documentId, tenantId]
  );
  if (!row) throw AppError.notFound("DOCUMENT_NOT_FOUND", "Document not found");
  return row;
};

/* ========================================================================== */
/* Templates                                                                  */
/* ========================================================================== */

exports.listTemplatesDB = async (tenantId) => {
  const { query } = pool();
  return query(
    `SELECT id, country, name, is_default, created_by, created_at, updated_at, LENGTH(body) AS body_length
       FROM staff_contract_templates WHERE tenant_id = ? ORDER BY is_default DESC, id ASC`,
    [tenantId]
  );
};

exports.getTemplateDB = async (tenantId, templateId) => {
  const { queryOne } = pool();
  const row = await queryOne(
    `SELECT * FROM staff_contract_templates WHERE id = ? AND tenant_id = ?`,
    [templateId, tenantId]
  );
  if (!row) throw AppError.notFound("TEMPLATE_NOT_FOUND", "Contract template not found");
  return row;
};

exports.saveTemplateDB = async (tenantId, payload = {}, username = null) => {
  const { withTransaction, queryOne } = pool();
  const { id = null, country = null, name = null, body = null, is_default = 0 } = payload;
  if (!name || !body) throw AppError.badRequest("VALIDATION_ERROR", "name and body are required");

  return withTransaction(async (conn) => {
    if (id) {
      await conn.query(
        `UPDATE staff_contract_templates SET country = ?, name = ?, body = ?, is_default = ? WHERE id = ? AND tenant_id = ?`,
        [country, name, body, is_default ? 1 : 0, id, tenantId]
      );
      const [rows] = await conn.query(`SELECT * FROM staff_contract_templates WHERE id = ?`, [id]);
      return rows[0];
    }
    const [ins] = await conn.query(
      `INSERT INTO staff_contract_templates (tenant_id, country, name, body, is_default, created_by)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [tenantId, country, name, body, is_default ? 1 : 0, username]
    );
    const [rows] = await conn.query(`SELECT * FROM staff_contract_templates WHERE id = ?`, [ins.insertId]);
    return rows[0];
  });
};

exports.deleteTemplateDB = async (tenantId, templateId) => {
  const { query } = pool();
  const result = await query(
    `DELETE FROM staff_contract_templates WHERE id = ? AND tenant_id = ?`,
    [templateId, tenantId]
  );
  if (!result || result.affectedRows === 0) {
    throw AppError.notFound("TEMPLATE_NOT_FOUND", "Contract template not found");
  }
  return { deleted: true };
};

/**
 * Copy a preset template (by country) into the tenant library.
 */
exports.installPresetDB = async (tenantId, country, username = null) => {
  const preset = presetTemplatesFor(country);
  const installed = [];
  for (const template of preset) {
    installed.push(await exports.saveTemplateDB(tenantId, { ...template, is_default: 0 }, username));
  }
  return installed;
};

/**
 * Build the placeholder values for a contract (the merge values the print
 * view and the template preview use).
 */
exports.buildContractValues = (contract, extras = {}) => ({
  company_name: extras.company_name || "The Company",
  employee_name: contract?.employee_name || "",
  employee_code: contract?.employee_code || "",
  designation: contract?.designation || "",
  department: contract?.department_name || contract?.department || "",
  employment_type: contract?.kind || "employment",
  start_date: contract?.start_date || "",
  end_date: contract?.end_date ? ` until ${contract.end_date}` : "",
  salary: String(contract?.salary ?? ""),
  payment_structure: contract?.payment_structure || "",
  working_hours: extras.working_hours || "40",
  probation_months: extras.probation_months || "3",
  notice_period_days: extras.notice_period_days || "30",
  leave_days: extras.leave_days || "12",
  city: extras.city || "",
  today: new Date().toISOString().slice(0, 10),
  ...extras,
});

/**
 * The print view: fetch contract + template, merge, render HTML.
 */
exports.renderContractPrintViewDB = async (tenantId, contractId, templateId = null, extras = {}) => {
  const contract = await exports.getContractDB(tenantId, contractId);
  let template = templateId
    ? await exports.getTemplateDB(tenantId, templateId)
    : await pool()
        .queryOne(
          `SELECT * FROM staff_contract_templates WHERE tenant_id = ? ORDER BY is_default DESC, id ASC LIMIT 1`,
          [tenantId]
        );
  if (!template) {
    template = presetTemplatesFor(extras.country || "IN")[0];
  }
  const values = exports.buildContractValues(contract, extras);
  return {
    html: renderContractHtml(contract, template, values),
    template: { id: template.id ?? null, name: template.name },
    placeholders: PRESET_PLACEHOLDERS,
  };
};

exports.escapeHtml = escapeHtml;
exports.mergeTemplate = mergeTemplate;
exports.renderContractHtml = renderContractHtml;
exports.presetTemplatesFor = presetTemplatesFor;
exports.PRESET_TEMPLATES = PRESET_TEMPLATES;
exports.PRESET_PLACEHOLDERS = PRESET_PLACEHOLDERS;
