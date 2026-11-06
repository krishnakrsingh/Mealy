/**
 * Printable QR sheets (backlog 6.10).
 *
 * The HTML payload is built by pure functions with an INJECTED QR renderer, so
 * the test renders the real payloads without a database and without image
 * work: every card must carry a QR data URL (the PNG) and the sheet must be a
 * printable, self-contained A4 document.
 */

require("dotenv").config({ path: require("path").join(__dirname, "..", "..", ".env") });
process.env.DATABASE_URL =
  process.env.DATABASE_URL || "mysql://root:root@127.0.0.1:3306/restropro_test";

const { test } = require("node:test");
const assert = require("node:assert/strict");

const pool = require("../../src/db/pool");
const qrSheet = require("../../src/services/qr_sheet.service");

/** A deterministic fake QR renderer (shows up in the HTML as a data URL). */
const fakeQr = (text) => `data:image/png;base64,QR(${text})`;

test("escapeHtml neutralises markup in table names", () => {
  assert.equal(
    qrSheet.escapeHtml('Table "A" <b>&</b>'),
    "Table &quot;A&quot; &lt;b&gt;&amp;&lt;/b&gt;"
  );
});

test("the menu URL is /qr-menu/<code> with the code URL-encoded", () => {
  assert.equal(
    qrSheet.buildMenuUrl("https://app.example.com/", "tok en"),
    "https://app.example.com/qr-menu/tok%20en"
  );
  assert.equal(
    qrSheet.buildMenuUrl("https://app.example.com", "abc"),
    "https://app.example.com/qr-menu/abc"
  );
});

test("the A4 sheet HTML is a printable document with one QR data URL per card", () => {
  const html = qrSheet.buildSheetHtml({
    title: "Downtown — Table QR sheet",
    subtitle: "Two cards per row.",
    cards: [
      { title: "Table 1", menuUrl: "https://app.test/qr-menu/t1", dataUrl: fakeQr("https://app.test/qr-menu/t1") },
      { title: "Table 2", menuUrl: "https://app.test/qr-menu/t2", dataUrl: fakeQr("https://app.test/qr-menu/t2") },
      { title: 'Table <3"&>', menuUrl: "https://app.test/qr-menu/t3", dataUrl: fakeQr("https://app.test/qr-menu/t3") },
    ],
  });

  // everything a browser needs to print it
  assert.ok(html.startsWith("<!DOCTYPE html>"));
  assert.ok(html.includes("@page { size: A4 portrait"));
  assert.ok(html.includes("@media print"));

  // the 2-up grid
  assert.ok(html.includes("grid-template-columns: 1fr 1fr"));

  // a QR data URL per table card
  const dataUrls = html.match(/data:image\/png;base64,[^"]+/g) || [];
  assert.equal(dataUrls.length, 3);
  assert.ok(dataUrls[0].includes("QR(https://app.test/qr-menu/t1)"));

  // the table name and menu URL are printed on the card
  assert.ok(html.includes("Table 1"));
  assert.ok(html.includes("https://app.test/qr-menu/t2"));
  // and the name is escaped
  assert.ok(html.includes("Table &lt;3&quot;&amp;&gt;"));
});

test("the outlet sheet queries the outlet and its tables, then renders one card per table", async () => {
  const outlet = { id: 5, tenant_id: 2, name: "Downtown", display_token: "disp_tok" };
  const tables = [
    { id: 1, table_title: "T1", floor: 0, qr_token: "tbl-1" },
    { id: 2, table_title: "T2", floor: 0, qr_token: "tbl-2" },
    { id: 3, table_title: "No QR", floor: 1, qr_token: null },
  ];

  pool.setPool({
    query: async (sql) => (sql.includes("FROM outlets") ? [outlet] : tables),
  });

  try {
    const sheet = await qrSheet.buildOutletSheet(2, 5, { baseUrl: "https://app.test", renderQr: fakeQr });

    assert.deepEqual(sheet.outlet, { id: 5, name: "Downtown" });
    assert.equal(sheet.cards.length, 2, "tables without a qr_token are skipped");
    assert.equal(sheet.cards[0].title, "T1");
    assert.equal(sheet.cards[1].menu_url, "https://app.test/qr-menu/tbl-2");
    assert.match(sheet.cards[0].qr_data_url, /^data:image\/png;base64,/);

    // the HTML payload matches the cards
    const dataUrls = sheet.html.match(/data:image\/png;base64,[^"]+/g) || [];
    assert.equal(dataUrls.length, sheet.cards.length);
  } finally {
    pool.setPool(null);
  }
});

test("an unknown outlet is a clean 404, never an empty sheet", async () => {
  pool.setPool({
    query: async () => [],
  });

  try {
    await assert.rejects(() => qrSheet.buildOutletSheet(2, 99, { renderQr: fakeQr }), /Outlet not found/);
  } finally {
    pool.setPool(null);
  }
});

test("the counter sheet carries the walk-in code plus the token board card", async () => {
  const outlet = { id: 5, tenant_id: 2, name: "Downtown", display_token: "disp_tok" };
  pool.setPool({
    query: async (sql) => {
      if (sql.includes("FROM outlets")) return [outlet];
      if (sql.includes("FROM store_details")) {
        return [{ unique_qr_code: "store-qr", store_name: "Downtown" }];
      }
      return [];
    },
  });

  try {
    const sheet = await qrSheet.buildCounterSheet(2, 5, { baseUrl: "https://app.test", renderQr: fakeQr });

    assert.equal(sheet.cards.length, 2);
    assert.equal(sheet.cards[0].menu_url, "https://app.test/qr-menu/store-qr");
    assert.ok(sheet.cards[1].menu_url.includes("/token-board/5"));
    assert.ok(sheet.cards[1].menu_url.includes("token=disp_tok"));

    const dataUrls = sheet.html.match(/data:image\/png;base64,[^"]+/g) || [];
    assert.equal(dataUrls.length, 2);
  } finally {
    pool.setPool(null);
  }
});

test("a counter sheet without a display token still prints the walk-in card", async () => {
  const outlet = { id: 5, tenant_id: 2, name: "Downtown", display_token: null };
  pool.setPool({
    query: async (sql) => {
      if (sql.includes("FROM outlets")) return [outlet];
      if (sql.includes("FROM store_details")) {
        return [{ unique_qr_code: "store-qr", store_name: "Downtown" }];
      }
      return [];
    },
  });

  try {
    const sheet = await qrSheet.buildCounterSheet(2, 5, { baseUrl: "https://app.test", renderQr: fakeQr });
    assert.equal(sheet.cards.length, 1);
    assert.ok(!sheet.html.includes("token-board"));
  } finally {
    pool.setPool(null);
  }
});

test("the per table PNG export is a data URL of the menu link", async () => {
  pool.setPool({
    query: async (sql) => {
      if (sql.includes("FROM outlets")) {
        return [{ id: 5, tenant_id: 2, name: "Downtown", display_token: null }];
      }
      if (sql.includes("FROM store_tables")) {
        return [{ id: 1, table_title: "T1", qr_token: "tbl-1" }];
      }
      return [];
    },
  });

  try {
    const png = await qrSheet.buildTablePng(2, 5, 1, { baseUrl: "https://app.test", renderQr: fakeQr });
    assert.equal(png.menu_url, "https://app.test/qr-menu/tbl-1");
    assert.equal(png.data_url, "data:image/png;base64,QR(https://app.test/qr-menu/tbl-1)");

    pool.setPool({
      query: async (sql) => {
        if (sql.includes("FROM outlets")) {
          return [{ id: 5, tenant_id: 2, name: "Downtown", display_token: null }];
        }
        return [];
      },
    });
    await assert.rejects(() => qrSheet.buildTablePng(2, 5, 77, { renderQr: fakeQr }), /no QR token/);
  } finally {
    pool.setPool(null);
  }
});
