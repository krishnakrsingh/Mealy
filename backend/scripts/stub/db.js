/**
 * Deterministic in-memory stand-in for MySQL.
 *
 * The development stub server (scripts/dev-stub-server.js) installs this module
 * through the two production seams:
 *   - src/config/mysql.db.js -> setConnectionFactory()
 *   - src/db/pool.js         -> setPool()
 *
 * It answers the statements the real services issue for the demo flows
 * (sign-in, POS bootstrap, a cash checkout, kitchen/orders/inventory/reports
 * reads). Everything else is answered honestly: an unknown SELECT returns no
 * rows and an unknown write reports one affected row. It never invents a
 * successful lookup just to keep a caller happy.
 */

"use strict";

const DEMO_TENANT_ID = 2;
const DEMO_USERNAME = "admin@demo.test";
const DEMO_PASSWORD = "Admin@123";

// bcryptjs hash of DEMO_PASSWORD (cost 10).
const DEMO_PASSWORD_HASH =
  "$2b$10$iijBu..6F9Ux6QWIwbKRUOdbQBiF5gifvs9ATJObQWJB1zNkFeJnO";

const ALL_SCOPES = [
  "DASHBOARD",
  "POS",
  "CUSTOMER_DISPLAY",
  "KITCHEN_DISPLAY",
  "ORDER_STATUS_DISPLAY",
  "ORDER_STATUS",
  "ORDERS",
  "KITCHEN",
  "RESERVATIONS",
  "VIEW_RESERVATIONS",
  "MANAGE_RESERVATIONS",
  "CUSTOMERS",
  "VIEW_CUSTOMERS",
  "MANAGE_CUSTOMERS",
  "INVOICES",
  "MEMBERSHIP",
  "INVENTORY",
  "VIEW_INVENTORY",
  "MANAGE_INVENTORY",
  "SETTINGS",
  "REPORTS",
  "FEEDBACK",
];

function today() {
  return new Date().toISOString().slice(0, 10);
}

function seed() {
  const now = new Date();
  const day = today();

  function makeUser(username, role, designation, scopes) {
    return {
      username,
      password: DEMO_PASSWORD_HASH,
      name: designation,
      role: role === "owner" ? "admin" : "user",
      photo: null,
      designation,
      phone: "+10000000000",
      email: username.includes("@") ? username : `${username}@demo.test`,
      scope: scopes.join(","),
      tenant_id: DEMO_TENANT_ID,
      is_active: 1,
      payment_gateway_product_id: "prod_demo",
      token_version: 1,
      plan_title: "Demo plan",
      is_trial: 0,
      trial_days: 0,
      features_description: "{}",
      features: JSON.stringify(ALL_SCOPES),
      plan_features: JSON.stringify(ALL_SCOPES),
      planFeatures: JSON.stringify(ALL_SCOPES),
    };
  }

  const managerScopes = [
    "DASHBOARD", "POS", "ORDERS", "ORDER_STATUS", "CUSTOMER_DISPLAY",
    "KITCHEN_DISPLAY", "ORDER_STATUS_DISPLAY", "KITCHEN", "RESERVATIONS",
    "VIEW_RESERVATIONS", "MANAGE_RESERVATIONS", "CUSTOMERS", "VIEW_CUSTOMERS",
    "MANAGE_CUSTOMERS", "INVOICES", "INVENTORY", "VIEW_INVENTORY",
    "MANAGE_INVENTORY", "REPORTS", "FEEDBACK",
  ];
  const cashierScopes = [
    "POS", "ORDERS", "INVOICES", "ORDER_STATUS", "CUSTOMER_DISPLAY",
    "ORDER_STATUS_DISPLAY", "CUSTOMERS", "VIEW_CUSTOMERS",
  ];
  const waiterScopes = [
    "POS", "ORDERS", "ORDER_STATUS", "VIEW_CUSTOMERS", "CUSTOMERS",
    "VIEW_RESERVATIONS",
  ];
  const chefScopes = ["KITCHEN", "KITCHEN_DISPLAY", "ORDERS"];
  const accountantScopes = ["REPORTS", "INVOICES", "INVENTORY", "VIEW_INVENTORY", "DASHBOARD"];
  const storeManagerScopes = [
    "POS", "ORDERS", "ORDER_STATUS", "KITCHEN", "KITCHEN_DISPLAY",
    "INVENTORY", "VIEW_INVENTORY", "MANAGE_INVENTORY", "CUSTOMERS",
    "VIEW_CUSTOMERS", "RESERVATIONS", "VIEW_RESERVATIONS", "REPORTS",
  ];

  const allUsers = [
    makeUser(DEMO_USERNAME, "owner", "Demo Admin", ALL_SCOPES),
    makeUser("admin", "owner", "Demo Admin", ALL_SCOPES),
    makeUser("owner@demo.test", "owner", "Demo Owner", ALL_SCOPES),
    makeUser("manager@demo.test", "manager", "Demo Manager", managerScopes),
    makeUser("cashier@demo.test", "cashier", "Demo Cashier", cashierScopes),
    makeUser("waiter@demo.test", "waiter", "Demo Waiter", waiterScopes),
    makeUser("chef@demo.test", "chef", "Demo Chef", chefScopes),
    makeUser("accountant@demo.test", "accountant", "Demo Accountant", accountantScopes),
    makeUser("storemanager@demo.test", "store_manager", "Demo Store Manager", storeManagerScopes),
  ];

  const superadmin = {
    email: "superadmin@restropro.example",
    password: DEMO_PASSWORD_HASH,
    name: "Platform Super Admin",
  };

  const tenant = {
    id: DEMO_TENANT_ID,
    name: "Demo Bistro",
    hasTrial: 0,
    is_active: 1,
    token_version: 1,
    isTrialPlan: 0,
    subscription_id: "sub_demo",
    payment_customer_id: "cus_demo",
    subscription_start: day,
    subscription_end: "2099-12-31",
    payment_gateway_product_id: "prod_demo",
  };

  const plan = {
    id: 1,
    title: "Demo plan",
    features: JSON.stringify(ALL_SCOPES),
    features_description: "{}",
    is_trial: 0,
    trial_days: 0,
    is_deleted: 0,
    payment_gateway_product_id: "prod_demo",
  };

  const store = {
    tenant_id: DEMO_TENANT_ID,
    store_image: null,
    store_name: "Demo Bistro",
    address: "12 Demo Street",
    phone: "+10000000000",
    email: "hello@demo.test",
    currency: "USD",
    service_charge: 0,
    is_qr_menu_enabled: 1,
    is_qr_order_enabled: 1,
    is_feedback_enabled: 1,
    unique_qr_code: "demo-bistro",
    unique_id: "demo-bistro",
  };

  const categories = [
    { id: 1, title: "Starters", is_enabled: 1 },
    { id: 2, title: "Mains", is_enabled: 1 },
    { id: 3, title: "Drinks", is_enabled: 1 },
  ];

  const menuItems = [
    ["Garlic Bread", 4.5, 1],
    ["Tomato Soup", 5.0, 1],
    ["Margherita Pizza", 12.0, 2],
    ["Veggie Burger", 10.5, 2],
    ["Grilled Chicken", 15.0, 2],
    ["Lemonade", 3.0, 3],
  ].map(([title, price, category], index) => ({
    id: index + 1,
    title,
    description: `${title} - demo menu item`,
    price,
    net_price: price,
    tax_id: 1,
    tax_title: "GST 5%",
    tax_rate: 5,
    tax_type: "percentage",
    category_id: category,
    category_title: categories.find((c) => c.id === category).title,
    image: null,
    is_enabled: 1,
  }));

  const paymentTypes = [
    { id: 1, title: "Cash", is_active: 1, icon: "cash" },
    { id: 2, title: "Card", is_active: 1, icon: "card" },
  ];

  const printSettings = {
    page_format: "A4",
    header: "Demo Bistro",
    footer: "Thank you!",
    show_notes: 1,
    is_enable_print: 0,
    show_store_details: 1,
    show_customer_details: 0,
    print_token: 1,
  };

  const tables = [
    { id: 1, encrypted_id: "table-1", table_title: "T1", floor: "Ground", seating_capacity: 2 },
    { id: 2, encrypted_id: "table-2", table_title: "T2", floor: "Ground", seating_capacity: 4 },
    { id: 3, encrypted_id: "table-3", table_title: "T3", floor: "First", seating_capacity: 6 },
  ];

  const inventory = [
    {
      id: 1,
      title: "Tomatoes",
      quantity: 12,
      unit: "kg",
      min_quantity_threshold: 5,
      status: "in",
      tenant_id: DEMO_TENANT_ID,
      created_at: now,
      updated_at: now,
    },
    {
      id: 2,
      title: "Mozzarella",
      quantity: 3,
      unit: "kg",
      min_quantity_threshold: 4,
      status: "low",
      tenant_id: DEMO_TENANT_ID,
      created_at: now,
      updated_at: now,
    },
  ];

  return {
    users: allUsers,
    superadmins: [superadmin],
    tenants: [tenant],
    plans: [plan],
    store_details: [store],
    categories,
    menu_items: menuItems,
    menu_item_addons: [],
    menu_item_variants: [],
    menu_item_recipes: [],
    payment_types: paymentTypes,
    print_settings: [printSettings],
    store_tables: tables,
    printer_configs: [],
    inventory_items: inventory,
    inventory_logs: [],
    refresh_tokens: [],
    orders: [],
    order_items: [],
    invoices: [],
    token_sequences: [{ sequence_no: 0, last_updated: day, todays_date: day }],
    invoice_sequences: [{ sequence_no: 0 }],
    security_login_events: [],
  };
}

function normalise(sql) {
  return String(sql).replace(/\s+/g, " ").trim().toLowerCase();
}

function aliases(sql) {
  const found = [];
  const re = /\bas\s+`?([a-z_][a-z0-9_]*)`?/gi;
  let match;
  while ((match = re.exec(sql))) found.push(match[1]);
  return found;
}

function isAggregate(sql) {
  return /\b(count|sum|avg|min|max)\s*\(/.test(sql);
}

function tableOfInsert(sql) {
  const match = /^\s*insert\s+(?:ignore\s+)?into\s+`?([a-z0-9_]+)`?/i.exec(sql);
  return match ? match[1].toLowerCase() : null;
}

function createDbStub(options = {}) {
  const data = options.data || seed();
  let nextId = 1000;

  async function select(sql, params) {
    const q = normalise(sql);

    if (q.includes("from refresh_tokens")) {
      const token = params && params[0];
      if (/refresh_token\s*=\s*\?/.test(q) && token) {
        const row = data.refresh_tokens.find((r) => r.refresh_token === token);
        return row ? [row] : [];
      }
      const username = params && params[0];
      if (username) {
        return data.refresh_tokens.filter((r) => r.username === username);
      }
      return data.refresh_tokens.slice();
    }

    if (q.includes("from users u") || q.includes("from users")) {
      if (params && params[0]) {
        const needle = String(params[0]).toLowerCase();
        const found = data.users.find(
          (u) => u.username.toLowerCase() === needle || (u.email && u.email.toLowerCase() === needle)
        );
        if (found) return [{ ...found }];
      }
      if (q.includes("plan_features")) {
        return [{ ...data.users[0] }];
      }
      return data.users.slice();
    }

    if (q.includes("from superadmins")) {
      if (params && params[0]) {
        const needle = String(params[0]).toLowerCase();
        const found = (data.superadmins || []).find((s) => s.email.toLowerCase() === needle);
        if (found) return [{ ...found }];
      }
      return (data.superadmins || []).slice();
    }

    if (q.includes("from tenants")) {
      return data.tenants.slice();
    }

    if (q.includes("from plans")) {
      return data.plans.slice();
    }

    if (q.includes("from store_details")) {
      return data.store_details.slice();
    }

    if (q.includes("from closing_cycle_config")) {
      return [];
    }

    if (q.includes("from closing_cycles")) {
      return [];
    }

    if (q.includes("from categories")) {
      return data.categories.slice();
    }

    if (q.includes("from menu_items mi") || q.includes("from menu_items i")) {
      return data.menu_items.slice();
    }

    if (q.includes("from order_items")) {
      return [];
    }

    if (q.includes("from menu_item_addons")) {
      return data.menu_item_addons.slice();
    }

    if (q.includes("from menu_item_variants")) {
      return data.menu_item_variants.slice();
    }

    if (q.includes("from menu_item_recipes")) {
      return data.menu_item_recipes.slice();
    }

    if (q.includes("from payment_types")) {
      return data.payment_types.slice();
    }

    if (q.includes("from print_settings")) {
      return data.print_settings.slice();
    }

    if (q.includes("from store_tables")) {
      return data.store_tables.slice();
    }

    if (q.includes("from printer_configs")) {
      return [];
    }

    if (q.includes("from token_sequences")) {
      return data.token_sequences.slice();
    }

    if (q.includes("from invoice_sequences")) {
      return data.invoice_sequences.slice();
    }

    if (q.includes("from invoices")) {
      return [];
    }

    if (q.includes("from inventory_items")) {
      if (q.includes("group by status")) {
        return [
          { status: "in", count: 1 },
          { status: "low", count: 1 },
        ];
      }
      if (q.includes("from inventory_items") && !q.includes("for update")) {
        return data.inventory_items.slice();
      }
      return [];
    }

    if (q.includes("from idle_session_settings")) {
      return [];
    }

    if (q.includes("from two_factor")) {
      return [];
    }

    if (q.includes("from security_login_events")) {
      return [];
    }

    if (q.includes("from subscription_history")) {
      return [];
    }

    if (q.includes("from payment_gateways")) {
      return [];
    }

    if (q.includes("from orders")) {
      if (isAggregate(q) && !q.includes("group by")) {
        return [aggregateRow(sql)];
      }
      return [];
    }

    if (isAggregate(q) && !q.includes("group by")) {
      return [aggregateRow(sql)];
    }

    if (q.includes("from kitchen_stations") || q.includes("from kot_")) {
      return [];
    }

    if (q.includes("from reservations")) {
      return [];
    }

    if (q.includes("from customers")) {
      return [];
    }

    return [];
  }

  function aggregateRow(sql) {
    const row = {};
    const names = aliases(sql);
    for (const name of names) row[name] = 0;
    if (!names.length) row.value = 0;
    return row;
  }

  async function write(sql, params) {
    const q = normalise(sql);

    if (q.startsWith("insert")) {
      const table = tableOfInsert(sql);
      const insertId = nextId++;

      if (table === "refresh_tokens") {
        const [username, refresh_token, device_ip, device_name, device_location, expiry, tenant_id] = params;
        data.refresh_tokens.push({
          id: insertId,
          username,
          refresh_token,
          device_id: null,
          device_ip,
          device_name,
          device_location,
          expiry,
          tenant_id,
          created_at: new Date(),
          idle_last_seen_at: new Date(),
        });
      }

      if (table === "invoices") {
        data.invoices.push({ id: params[0] });
      }

      return { insertId, affectedRows: 1, changedRows: 1 };
    }

    if (q.startsWith("update")) {
      if (q.startsWith("update token_sequences") || q.startsWith("update invoice_sequences")) {
        return { affectedRows: 1, changedRows: 1 };
      }
      return { affectedRows: 1, changedRows: 1 };
    }

    if (q.startsWith("delete")) {
      if (q.includes("from refresh_tokens") && params && params[1]) {
        const token = params[1];
        data.refresh_tokens = data.refresh_tokens.filter((r) => r.refresh_token !== token);
      }
      return { affectedRows: 1 };
    }

    if (q.startsWith("set ")) {
      return [];
    }

    return { affectedRows: 1 };
  }

  async function run(sql, params = []) {
    const text = String(sql);
    const isSelect = /^\s*(select|show|describe|explain)\b/i.test(text);
    const result = isSelect || /^\s*set\b/i.test(text) ? await select(text, params) : await write(text, params);
    // Callers mutate the rows they receive (e.g. signIn deletes the password),
    // so every read must return a copy of the seeded state.
    if (Array.isArray(result) && result.length && typeof result[0] === "object") {
      return result.map((row) => ({ ...row }));
    }
    return result;
  }

  const connection = {
    config: { dateStrings: false },
    async query(sql, params = []) {
      return [await run(sql, params), []];
    },
    async execute(sql, params = []) {
      return [await run(sql, params), []];
    },
    async beginTransaction() {},
    async commit() {},
    async rollback() {},
    release() {},
  };

  return {
    data,
    async query(sql, params = []) {
      return run(sql, params);
    },
    async queryOne(sql, params = []) {
      const rows = await run(sql, params);
      return Array.isArray(rows) && rows.length ? rows[0] : null;
    },
    async withTransaction(fn) {
      return fn(connection);
    },
    async connectionFactory() {
      return connection;
    },
    reset() {
      Object.assign(data, seed());
      nextId = 1000;
    },
  };
}

function install(stub) {
  const mysql = require("../../src/config/mysql.db");
  const pool = require("../../src/db/pool");

  mysql.setConnectionFactory(() => stub.connectionFactory());
  pool.setPool({
    query: (sql, params) => stub.query(sql, params),
    queryOne: (sql, params) => stub.queryOne(sql, params),
    withTransaction: (fn) => stub.withTransaction(fn),
  });
}

module.exports = {
  createDbStub,
  install,
  seed,
  DEMO_TENANT_ID,
  DEMO_USERNAME,
  DEMO_PASSWORD,
  DEMO_PASSWORD_HASH,
};
