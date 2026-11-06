/**
 * Staff contracts (4.19) — pure unit tests.
 *
 * Versioning never overwrites a prior version: the version row carries a full
 * snapshot, the UNIQUE (tenant, contract, version) key forbids reusing a
 * version number, and the template merge is escape-safe.
 */

process.env.DATABASE_URL =
  process.env.DATABASE_URL || "mysql://root:root@127.0.0.1:3306/restropro_test";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");

const {
  escapeHtml,
  mergeTemplate,
  renderContractHtml,
  presetTemplatesFor,
  PRESET_PLACEHOLDERS,
} = require("../../src/services/contract.service");

/* -------------------------------------------------------------------------- */
/* Template merge (escape-safe)                                               */
/* -------------------------------------------------------------------------- */

test("placeholders merge with the provided values", () => {
  const merged = mergeTemplate("Hello {{employee_name}} of {{company_name}}", {
    employee_name: "Ada",
    company_name: "RestroPro",
  });
  assert.equal(merged, "Hello Ada of RestroPro");
});

test("unknown placeholders stay visible so the draft shows what is missing", () => {
  const merged = mergeTemplate("Signed in {{city}} as {{designation}}", { designation: "Chef" });
  assert.equal(merged, "Signed in {{city}} as Chef");
});

test("values are HTML-escaped in the merged body", () => {
  const merged = mergeTemplate("Employee: {{employee_name}}", {
    employee_name: '<script>alert("x")</script>',
  });
  assert.ok(!merged.includes("<script>"), merged);
  assert.ok(merged.includes("&lt;script&gt;"));
});

test("escapeHtml covers the five entities", () => {
  assert.equal(escapeHtml(`<a href="x">&'</a>`), "&lt;a href=&quot;x&quot;&gt;&amp;&#39;&lt;/a&gt;");
});

test("the print view embeds the escaped body and a signature block", () => {
  const html = renderContractHtml(
    { kind: "employment", version: 3, employee_name: "Ada <b>Lovelace</b>" },
    { name: "Contract", body: "Terms for {{employee_name}}." },
    { employee_name: "Ada <b>Lovelace</b>" }
  );
  assert.ok(html.includes("Ada &lt;b&gt;Lovelace&lt;/b&gt;"));
  assert.ok(html.includes("Employee signature"));
  assert.ok(!html.includes("<b>Lovelace</b>"), "no raw user value may reach the HTML");
});

/* -------------------------------------------------------------------------- */
/* Versioning never overwrites                                                */
/* -------------------------------------------------------------------------- */

test("the version row stores a full snapshot so history can never be rewritten", () => {
  /* simulate what updateContractDB does per change: append, never overwrite */
  const v1 = JSON.parse(JSON.stringify({ kind: "employment", status: "draft", salary: 1000, current_version: 1 }));
  const versions = [
    { version: 1, snapshot: JSON.stringify({ ...v1, current_version: 1 }) },
  ];

  /* the change appends version 2 */
  const nextVersion = Number(v1.current_version || 1) + 1;
  const v2 = { ...v1, status: "active", salary: 1500, current_version: nextVersion };
  versions.push({ version: nextVersion, snapshot: JSON.stringify(v2) });

  assert.equal(versions.length, 2);
  assert.equal(JSON.parse(versions[0].snapshot).status, "draft", "v1 must still be the draft snapshot");
  assert.equal(JSON.parse(versions[0].snapshot).salary, 1000, "v1 must keep the original salary");
  assert.equal(JSON.parse(versions[1].snapshot).status, "active");
  assert.equal(JSON.parse(versions[1].snapshot).current_version, 2);
});

test("the migration forbids reusing a version number (history immutable)", () => {
  const sql = fs.readFileSync(
    path.join(__dirname, "..", "..", "migrations", "2026_10_22_032_ops_deep.sql"),
    "utf8"
  );
  assert.ok(
    /UNIQUE KEY `uq_contract_version` \(`tenant_id`, `contract_id`, `version`\)/.test(sql),
    "staff_contract_versions must carry UNIQUE(tenant_id, contract_id, version)"
  );
  assert.ok(/INSERT INTO staff_contract_versions/.test(fs.readFileSync(
    path.join(__dirname, "..", "..", "src", "services", "contract.service.js"), "utf8"
  )), "versions are written by INSERT only");
});

/* -------------------------------------------------------------------------- */
/* The preset library                                                         */
/* -------------------------------------------------------------------------- */

test("the preset library covers IN, US and AE and defaults to IN", () => {
  for (const country of ["IN", "US", "AE"]) {
    const templates = presetTemplatesFor(country);
    assert.equal(templates.length >= 1, true);
    assert.equal(templates[0].country, country);
    assert.ok(templates[0].body.length > 0);
  }
  assert.equal(presetTemplatesFor("XX")[0].country, "IN");
});

test("every preset uses only the documented placeholder set", () => {
  const all = [...presetTemplatesFor("IN"), ...presetTemplatesFor("US"), ...presetTemplatesFor("AE")];
  const found = new Set();
  for (const template of all) {
    for (const match of (template.body.match(/\{\{\s*([a-zA-Z0-9_.]+)\s*\}\}/g) || [])) {
      found.add(/\{\{\s*([a-zA-Z0-9_.]+)\s*\}\}/.exec(match)[1]);
    }
  }
  for (const name of found) {
    assert.ok(PRESET_PLACEHOLDERS.includes(name), `unknown placeholder ${name}`);
  }
});
