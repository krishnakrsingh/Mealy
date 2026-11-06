/**
 * Letter-head branding (15.9): print templates with {{token}} placeholders
 * per document type, with one default template per type.
 *
 * The DB pool is stubbed, so the template lifecycle runs without MySQL.
 */

process.env.DATABASE_URL =
  process.env.DATABASE_URL || "mysql://root:root@127.0.0.1:3306/restropro_test";

const test = require("node:test");
const assert = require("node:assert/strict");

const pool = require("../../src/db/pool");
const templates = require("../../src/services/print_template.service");

/* -------------------------------------------------------------------------- */
/* Pure helpers                                                               */
/* -------------------------------------------------------------------------- */

test("the letter-head document types are the documented ones", () => {
  assert.deepEqual([...templates.DOCUMENT_TYPES].sort(), [
    "bill",
    "delivery",
    "invoice",
    "kot",
    "label",
    "receipt",
    "refund",
    "shift_z",
    "void",
  ]);
});

test("the print mode is normalised to the supported set", () => {
  assert.deepEqual([...templates.PRINT_MODES].sort(), ["single", "split", "strip"]);
  assert.equal(templates.normalisePrintMode("STRIP"), "strip");
  assert.equal(templates.normalisePrintMode("weird"), null);
  assert.equal(templates.normalisePrintMode(undefined), null);
});

test("the template body resolves {{token}} placeholders from the payload", () => {
  const body = [
    "{{store_name}}",
    "{{store_address}}",
    "GSTIN: {{store_gstin}}",
    "Server: {{server_name}}",
  ].join("\n");

  const rendered = templates.renderTemplateBody(body, {
    store_name: "Spice Garden",
    store_address: "12 MG Road",
    store_gstin: "29ABCDE1234F1Z5",
  });

  assert.equal(
    rendered,
    ["Spice Garden", "12 MG Road", "GSTIN: 29ABCDE1234F1Z5", "Server: "].join("\n"),
    "a missing token renders empty instead of leaking the placeholder"
  );
});

test("nested tokens resolve through the payload path", () => {
  const rendered = templates.renderTemplateBody(
    "{{outlet.name}} — {{outlet.phone}}",
    { outlet: { name: "Downtown", phone: "+919876" } }
  );
  assert.equal(rendered, "Downtown — +919876");
});

test("rendering never mutates the payload and is deterministic", () => {
  const payload = { store_name: "A" };
  const body = "{{store_name}}";
  assert.equal(templates.renderTemplateBody(body, payload), templates.renderTemplateBody(body, payload));
  assert.deepEqual(payload, { store_name: "A" });
});

/* -------------------------------------------------------------------------- */
/* Template lifecycle (stubbed pool)                                          */
/* -------------------------------------------------------------------------- */

function installStub() {
  const state = { rows: [], nextId: 1 };
  const find = (id) => state.rows.find((r) => r.id === Number(id));

  const run = async (sql, params = []) => {
    if (sql.startsWith("INSERT INTO print_templates")) {
      const row = {
        id: state.nextId++,
        tenant_id: params[0],
        document_type: params[1],
        name: params[2],
        template_data: params[3],
        template_format: params[4],
        is_default: params[5],
        is_active: params[6],
        paper_size: params[7],
        copies: params[8],
        print_mode: params[10],
      };
      state.rows.push(row);
      return { insertId: row.id };
    }
    if (sql.startsWith("UPDATE print_templates SET is_default = 0")) {
      state.rows.forEach((r) => {
        if (r.tenant_id === params[0] && r.document_type === params[1]) r.is_default = 0;
      });
      return { affectedRows: 1 };
    }
    if (sql.startsWith("UPDATE print_templates SET")) {
      const row = find(params[params.length - 2]);
      if (row) {
        const assignments = sql.match(/SET ([\s\S]*?) WHERE/)[1];
        const columns = assignments.split(",").map((c) => c.trim().split(" =")[0]);
        columns.forEach((column, index) => {
          row[column] = params[index];
        });
      }
      return { affectedRows: 1 };
    }
    if (sql.startsWith("DELETE FROM print_templates")) {
      const index = state.rows.findIndex((r) => r.id === Number(params[0]) && r.tenant_id === params[1]);
      if (index === -1) return { affectedRows: 0 };
      state.rows.splice(index, 1);
      return { affectedRows: 1 };
    }
    if (sql.includes("FROM print_templates")) {
      if (sql.includes("is_default = 1")) {
        const row = state.rows.find(
          (r) => r.tenant_id === params[0] && r.document_type === params[1] && r.is_default === 1
        );
        return row ? [row] : [];
      }
      if (sql.includes("WHERE id = ?")) {
        const row = find(params[0]);
        return row && row.tenant_id === params[1] ? [row] : [];
      }
      return state.rows.filter((r) => r.tenant_id === params[0]);
    }
    return [];
  };

  pool.setPool({
    query: async (sql, params) => run(sql, params),
    withTransaction: async (fn) =>
      fn({ query: async (sql, params) => [await run(sql, params)] }),
  });

  return state;
}

const LETTERHEAD = "{{store_name}}\n{{store_address}}\nGSTIN: {{store_gstin}}\n----------------";

async function createLetterhead(state, overrides = {}) {
  return templates.createTemplate(1, {
    document_type: "receipt",
    name: "Branded letter-head",
    template_data: LETTERHEAD,
    template_format: "text",
    paper_size: 80,
    ...overrides,
  });
}

test("creating a template persists the letter-head body and defaults", async () => {
  const state = installStub();
  try {
    const row = await createLetterhead(state, { is_default: true });

    assert.equal(row.document_type, "receipt");
    assert.equal(row.is_default, 1);
    assert.match(row.template_data, /\{\{store_name\}\}/);
    assert.equal(row.template_format, "text");
    assert.equal(row.paper_size, 80);
  } finally {
    pool.setPool(null);
  }
});

test("a new default template demotes the previous default of the same type", async () => {
  const state = installStub();
  try {
    const first = await createLetterhead(state, { name: "Old head", is_default: true });
    const second = await createLetterhead(state, { name: "New head", is_default: true });

    assert.equal(find(state, first.id).is_default, 0, "the old default was demoted");
    assert.equal(find(state, second.id).is_default, 1);
  } finally {
    pool.setPool(null);
  }
});

function find(state, id) {
  return state.rows.find((r) => r.id === id);
}

test("an unknown document type is rejected", async () => {
  installStub();
  try {
    await assert.rejects(
      () => templates.createTemplate(1, { document_type: "poster", name: "X" }),
      (error) => error.status === 400 && error.code === "INVALID_DOCUMENT_TYPE"
    );
  } finally {
    pool.setPool(null);
  }
});

test("a template without a name is rejected", async () => {
  installStub();
  try {
    await assert.rejects(
      () => templates.createTemplate(1, { document_type: "receipt", name: "  " }),
      (error) => error.code === "TEMPLATE_NAME_REQUIRED"
    );
  } finally {
    pool.setPool(null);
  }
});

test("rendering the default template produces the branded letter-head", async () => {
  const state = installStub();
  try {
    await createLetterhead(state, { is_default: true });

    const rendered = await templates.renderDefaultTemplate(1, "receipt", {
      store_name: "Spice Garden",
      store_address: "12 MG Road",
      store_gstin: "29ABCDE1234F1Z5",
    });

    assert.equal(rendered.document_type, "receipt");
    assert.equal(rendered.format, "text");
    assert.equal(
      rendered.body,
      "Spice Garden\n12 MG Road\nGSTIN: 29ABCDE1234F1Z5\n----------------"
    );
  } finally {
    pool.setPool(null);
  }
});

test("a document type without a default template renders to null", async () => {
  installStub();
  try {
    assert.equal(await templates.renderDefaultTemplate(1, "kot", {}), null);
  } finally {
    pool.setPool(null);
  }
});

test("updating the letter-head body takes effect on the next render", async () => {
  const state = installStub();
  try {
    const row = await createLetterhead(state, { is_default: true });
    await templates.updateTemplate(1, row.id, {
      template_data: "{{store_name}} — the taste of home\n{{store_address}}",
    });

    const rendered = await templates.renderDefaultTemplate(1, "receipt", {
      store_name: "Spice Garden",
      store_address: "12 MG Road",
    });
    assert.equal(rendered.body, "Spice Garden — the taste of home\n12 MG Road");
  } finally {
    pool.setPool(null);
  }
});
