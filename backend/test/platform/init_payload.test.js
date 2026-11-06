/**
 * MON-05: the till never receives recipes, cost prices or stock.
 *
 * /pos/init is the terminal's master-data payload. It must not contain
 * recipe lines or net_price (cost); every bill is re-priced by the server
 * at checkout, so nothing the browser sends can make a bill cheaper.
 */

"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("http");
const path = require("path");

const { createDbStub, installStub, uninstallStub, BACKEND_ROOT } = require("../integration/_db-stub");

const TENANT_ID = 42;
const TENANT_USER = "cashier";

function rules() {
  return [
    {
      match: /FROM\s+tenants\s+where\s+id\s*=/i,
      rows: [{ id: TENANT_ID, is_active: 1, hasTrial: 0, token_version: 0 }],
    },
    {
      match: /FROM\s+users\s+u/i,
      rows: [
        {
          username: TENANT_USER,
          role: "admin",
          scope: "POS",
          plan_features: JSON.stringify(["POS", "ORDERS", "SETTINGS"]),
          is_active: 1,
          name: "Cashier",
        },
      ],
    },
    {
      match: /FROM\s+categories WHERE/,
      rows: [{ id: 1, title: "Mains", tenant_id: TENANT_ID, is_enabled: 1 }],
    },
    {
      match: /FROM\s+payment_types WHERE/,
      rows: [
        { id: 1, title: "Cash", is_active: 1, tenant_id: TENANT_ID, icon: null },
        { id: 2, title: "Card", is_active: 1, tenant_id: TENANT_ID, icon: null },
      ],
    },
    {
      match: /FROM\s+print_settings WHERE/,
      rows: [],
    },
    {
      match: /FROM\s+store_details WHERE/,
      rows: [{ id: 1, tenant_id: TENANT_ID, store_name: "Demo", service_charge: null }],
    },
    {
      match: /FROM\s+store_tables WHERE/,
      rows: [],
    },
    {
      match: /FROM\s+printer_configs WHERE/,
      rows: [],
    },
    {
      match: /FROM\s+menu_items\b/,
      rows: [
        {
          id: 1,
          title: "Paneer Tikka",
          price: 260,
          net_price: 100,
          tax_id: 1,
          category: "Mains",
          image: null,
          is_enabled: 1,
          // recipeItems column must never survive into the payload
        },
        {
          id: 2,
          title: "Butter Chicken",
          price: 380,
          net_price: 150,
          tax_id: 1,
          category: "Mains",
          image: null,
          is_enabled: 1,
        },
      ],
    },
    {
      match: /FROM\s+menu_item_addons WHERE/,
      rows: [],
    },
    {
      match: /FROM\s+menu_item_variants WHERE/,
      rows: [],
    },
  ];
}

async function request(options) {
  const app = require(path.join(BACKEND_ROOT, "src", "app.js"));
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();

  try {
    const headers = { ...(options.headers || {}) };
    if (options.token) headers.Cookie = `accessToken=${options.token}`;

    return await new Promise((resolve, reject) => {
      const req = http.request(
        { host: "127.0.0.1", port, method: options.method, path: options.path, headers },
        (res) => {
          const chunks = [];
          res.on("data", (c) => chunks.push(c));
          res.on("end", () => {
            const text = Buffer.concat(chunks).toString("utf8");
            let body = text;
            try {
              body = text ? JSON.parse(text) : null;
            } catch (e) { /* keep raw */ }
            resolve({ status: res.statusCode, body });
          });
        }
      );
      req.on("error", reject);
      req.end();
    });
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

let stub;
let jwt;

test.before(() => {
  stub = createDbStub({ rules: rules() });
  installStub(stub);
  jwt = require(path.join(BACKEND_ROOT, "src", "utils", "jwt.js"));
});

test.after(() => uninstallStub());

test.beforeEach(() => {
  stub.reset();
  stub.setRules(rules());
});

test("/pos/init never ships recipe lines or cost prices", async () => {
  const { generateAccessToken } = require(path.join(BACKEND_ROOT, "src", "utils", "jwt.js"));
  const token = generateAccessToken({
    tenant_id: TENANT_ID,
    username: TENANT_USER,
    name: "Cashier",
    role: "admin",
    tokenVersion: 0,
  });

  const res = await request({
    method: "GET",
    path: "/api/v1/pos/init",
    token,
  });

  assert.equal(res.status, 200, "init must succeed");
  const menuItems = res.body?.data?.menuItems || res.body?.menuItems || [];
  assert.ok(menuItems.length >= 2, "menu items must be returned");

  for (const item of menuItems) {
    assert.equal(
      item.recipeItems,
      undefined,
      `recipeItems must not be shipped to the till (item ${item.id})`
    );
    assert.equal(
      item.net_price,
      undefined,
      `net_price (cost) must not be shipped to the till (item ${item.id})`
    );
    assert.ok(
      typeof item.id === "number" && typeof item.price === "number",
      `item ${item.id} must still carry id and display price`
    );
  }
});

test("getPOSInitDataDB snapshot never ships recipe lines or cost prices", async () => {
  const posService = require(path.join(BACKEND_ROOT, "src", "services", "pos.service"));

  const snapshot = await posService.getPOSInitDataDB(TENANT_ID);
  const menuItems = snapshot.menuItems || [];

  for (const item of menuItems) {
    assert.equal(item.recipeItems, undefined, "snapshot: recipeItems must not be shipped");
    assert.equal(item.net_price, undefined, "snapshot: net_price must not be shipped");
  }
});
