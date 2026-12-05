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

const { PERMISSION_CATALOGUE } = require("../../src/config/permissions.config");
const {
  DEFAULT_ROLES,
  expandPermissionSelectors,
} = require("../../src/services/role.service");
const { encrypt } = require("../../src/utils/encryption");

// Known RFC-6238 base32 secret for the 2FA demo user. Encrypted with the
// same canonical helper and key the production service uses.
const TWO_FACTOR_SECRET = "JBSWY3DPEHPK3PXP";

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
    makeUser("2fa@demo.test", "owner", "Demo 2FA Owner", ALL_SCOPES),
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
    { id: 1, title: "Starters", is_enabled: 1, is_guest_visible: 1, sort_order: 100, tenant_id: DEMO_TENANT_ID },
    { id: 2, title: "Mains", is_enabled: 1, is_guest_visible: 1, sort_order: 200, tenant_id: DEMO_TENANT_ID },
    { id: 3, title: "Drinks", is_enabled: 1, is_guest_visible: 1, sort_order: 300, tenant_id: DEMO_TENANT_ID },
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
    // qrmenu.service selects `i.category AS category_id`; legacy screens use
    // category_id. Seed both so the real guest-menu query matches.
    category,
    category_title: categories.find((c) => c.id === category).title,
    tenant_id: DEMO_TENANT_ID,
    image: null,
    is_enabled: 1,
    is_available: 1,
    is_guest_visible: 1,
    sort_order: index + 1,
  }));

  const paymentTypes = [
    { id: 1, title: "Cash", is_active: 1, icon: "cash" },
    { id: 2, title: "Card", is_active: 1, icon: "card" },
    { id: 3, title: "UPI", is_active: 1, icon: "upi" },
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

  /* Canonical RBAC fixture. Without rows in these tables every login resolves
   * an empty permission set, so all roles land on an empty profile page and
   * every API call 403s. The sets come from the SAME DEFAULT_ROLES definition
   * production seeds, so role E2E exercises real authorization decisions. */
  const permissions = PERMISSION_CATALOGUE.map((p, index) => ({
    id: index + 1,
    code: p.code,
    module: p.module,
    is_active: 1,
  }));
  const permissionIdByCode = new Map(permissions.map((p) => [p.code, p.id]));
  const roles = DEFAULT_ROLES.map((definition, index) => ({
    id: index + 1,
    tenant_id: DEMO_TENANT_ID,
    slug: definition.slug,
    name: definition.name,
    is_active: 1,
  }));
  const roleBySlug = new Map(roles.map((r) => [r.slug, r]));
  const role_permissions = [];
  for (const definition of DEFAULT_ROLES) {
    const role = roleBySlug.get(definition.slug);
    for (const code of expandPermissionSelectors(definition.permissionSelectors)) {
      if (permissionIdByCode.has(code)) {
        role_permissions.push({ role_id: role.id, permission_id: permissionIdByCode.get(code) });
      }
    }
  }
  const roleSlugByUsername = {
    "admin@demo.test": "owner",
    "admin": "owner",
    "owner@demo.test": "owner",
    "manager@demo.test": "manager",
    "cashier@demo.test": "cashier",
    "waiter@demo.test": "waiter",
    "chef@demo.test": "chef",
    "accountant@demo.test": "accountant",
    "storemanager@demo.test": "store_manager",
    "2fa@demo.test": "owner",
  };
  const user_roles = allUsers
    .filter((u) => roleSlugByUsername[u.username])
    .map((u, index) => ({
      id: index + 1,
      username: u.username,
      role_id: roleBySlug.get(roleSlugByUsername[u.username]).id,
      tenant_id: DEMO_TENANT_ID,
    }));

  const accounts = [
    {
      id: 1,
      name: "Demo Platform Account",
      email: "account@demo.test",
      password_hash: DEMO_PASSWORD_HASH,
      status: "active",
      token_version: 1,
      email_verified_at: now,
      phone: "+10000000000",
      created_at: now,
      last_login_at: null,
    },
  ];
  const accountTenants = [
    {
      id: 1,
      account_id: 1,
      tenant_id: DEMO_TENANT_ID,
      role: "owner",
      is_owner: 1,
      custom_role_id: null,
      // Intentionally unset: the E2E must create the explicit link first.
      staff_username: null,
      is_active: 1,
    },
  ];

  return {
    users: allUsers,
    accounts,
    account_tenants: accountTenants,
    account_sessions: [],
    permissions,
    roles,
    role_permissions,
    user_roles,
    user_permissions: [],
    superadmins: [superadmin],
    tenants: [tenant],
    plans: [plan],
    store_details: [store],
    categories,
    menu_items: menuItems,
    menus: [
      {
        id: 1,
        tenant_id: DEMO_TENANT_ID,
        name: "Demo Menu",
        code: "demo-menu",
        description: null,
        available_from: null,
        available_to: null,
        available_days: null,
        ends_on_next_day: 0,
        is_active: 1,
        sort_order: 100,
      },
    ],
    menu_items_map: menuItems.map((item, index) => ({
      id: index + 1,
      tenant_id: DEMO_TENANT_ID,
      menu_id: 1,
      menu_item_id: item.id,
      sort_order: index + 1,
      is_active: 1,
      is_available: 1,
      price_override: null,
    })),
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
    guest_sessions: [],
    qr_orders: [],
    qr_order_items: [],
    suppliers: [],
    supplier_items: [],
    journal_entries: [],
    journal_lines: [],
    journal_entry_lines: [],
    chart_of_accounts: [
      { id: 1, tenant_id: DEMO_TENANT_ID, code: "CASH", name: "Cash", account_type: "current_asset", root_type: "Asset", is_group: 0, is_postable: 1, is_active: 1 },
      { id: 2, tenant_id: DEMO_TENANT_ID, code: "SALES", name: "Sales", account_type: "income", root_type: "Income", is_group: 0, is_postable: 1, is_active: 1 },
    ],
    discounts: [],
    discount_targets: [],
    discount_conditions: [],
    discount_reasons: [],
    order_discounts: [],
    payroll_runs: [],
    payroll_slips: [],
    purchase_orders: [],
    purchase_order_items: [],
    purchase_receipts: [],
    supplier_invoices: [],
    payment_refunds: [],
    employees: [],
    pay_profiles: [],
    attendance_entries: [],
    kiosk_sessions: [],
    two_factor_auth: [
      {
        id: 1,
        principal_type: "user",
        principal_id: "2fa@demo.test",
        tenant_id: DEMO_TENANT_ID,
        secret: encrypt(TWO_FACTOR_SECRET),
        status: "enabled",
        confirmed_at: now,
        enabled_at: now,
        last_used_at: null,
      },
      {
        id: 2,
        principal_type: "user",
        // Collision-free platform principal id used by superadmin.controller.
        principal_id: "superadmin@restropro.example",
        tenant_id: null,
        secret: encrypt(TWO_FACTOR_SECRET),
        status: "enabled",
        confirmed_at: now,
        enabled_at: now,
        last_used_at: null,
      },
    ],
    channel_settings: [
      {
        tenant_id: DEMO_TENANT_ID,
        outlet_id: 0,
        kiosk_code: "demo-kiosk",
        kiosk_mode: 1,
        is_active: 1,
        waiter_mode: 1,
        touch_mode: 1,
        kiosk_session_ttl_minutes: 30,
        kiosk_idle_timeout_seconds: 90,
        takeaway_menu_id: null,
        takeaway_packing_charge: 0,
      },
    ],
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

    if (q.includes("from accounts")) {
      const needle = params && params[0];
      const rows = data.accounts || [];
      if (needle !== undefined) {
        const found = rows.find(
          (row) =>
            String(row.id) === String(needle) ||
            String(row.email).toLowerCase() === String(needle).toLowerCase()
        );
        return found ? [{ ...found }] : [];
      }
      return rows.map((row) => ({ ...row }));
    }

    if (q.includes("from account_tenants")) {
      const rows = data.account_tenants || [];
      const accountId = params && params[0];
      const matched = rows.filter(
        (row) => accountId === undefined || Number(row.account_id) === Number(accountId)
      );
      // listAccountTenants() joins tenants/plans; decorate the same shape.
      return matched.map((row) => {
        const tenant = (data.tenants || []).find((t) => Number(t.id) === Number(row.tenant_id));
        const plan = (data.plans || []).find(
          (p) => p.payment_gateway_product_id === tenant?.payment_gateway_product_id
        );
        return {
          account_tenant_id: row.id,
          tenant_id: row.tenant_id,
          role: row.role,
          is_owner: row.is_owner,
          custom_role_id: row.custom_role_id,
          staff_username: row.staff_username || null,
          is_active: row.is_active,
          name: tenant?.name || `Tenant ${row.tenant_id}`,
          tenant_is_active: tenant?.is_active ?? 1,
          primary_currency: tenant?.currency || null,
          timezone: tenant?.timezone || null,
          payment_gateway_product_id: tenant?.payment_gateway_product_id || null,
          isTrialPlan: tenant?.isTrialPlan || 0,
          plan_title: plan?.title || null,
        };
      });
    }

    if (q.includes("from account_sessions")) {
      const token = params && params[0];
      const rows = data.account_sessions || [];
      if (token) {
        const found = rows.find((row) => row.refresh_token === token && !row.revoked_at);
        return found ? [{ ...found }] : [];
      }
      return rows.map((row) => ({ ...row }));
    }

    if (q.includes("from suppliers")) {
      const rows = data.suppliers || [];
      const onlyActive = q.includes("deleted_at");
      const byId = q.includes("where id = ?");
      return rows
        .filter((row) => (!onlyActive || !row.deleted_at) &&
          (!byId || Number(row.id) === Number(params?.[0])))
        .map((row) => ({ ...row }));
    }

    if (q.includes("from discounts") && (q.includes("where id = ?") || q.includes("d.id = ?"))) {
      const row = (data.discounts || []).find(
        (entry) => Number(entry.id) === Number(params?.[0])
      );
      return row ? [{ ...row }] : [];
    }

    if (q.includes("from journal_entry_lines")) {
      const entryId = Number(q.includes("jel.tenant_id") ? params?.[1] : params?.[0]);
      return (data.journal_entry_lines || [])
        .filter((row) => Number(row.journal_entry_id) === entryId)
        .map((row) => ({ ...row }));
    }

    if (q.includes("from purchase_order_items")) {
      const orderId = Number(params?.[0]);
      return (data.purchase_order_items || [])
        .filter((row) => Number(row.purchase_order_id) === orderId)
        .map((row) => ({ ...row }));
    }

    if (q.includes("from purchase_orders") && q.includes("id = ?")) {
      const rows = data.purchase_orders || [];
      const found = rows.find((row) => Number(row.id) === Number(params?.[0]));
      return found ? [{ ...found }] : [];
    }

    if (q.includes("from payment_refunds")) {
      const rows = data.payment_refunds || [];
      // lockRows() appends FOR UPDATE; honour the id predicate so a refund
      // action cannot act on the first row in the table.
      if (
        (q.includes("where id = ?") || q.includes("where r.id = ?")) &&
        params?.[0] !== undefined
      ) {
        const found = rows.find((row) => Number(row.id) === Number(params[0]));
        return found ? [{ ...found }] : [];
      }
      return rows.slice();
    }

    if (q.includes("from payroll_runs")) {
      const rows = data.payroll_runs || [];
      if ((q.includes("where id = ?") || q.includes("where pr.id = ?")) && params?.[0] !== undefined) {
        const found = rows.find((row) => Number(row.id) === Number(params[0]));
        return found ? [{ ...found }] : [];
      }
      return rows.slice();
    }

    if (q.includes("from channel_settings")) {
      const rows = data.channel_settings || [];
      if (q.includes("kiosk_code") && params && params[0]) {
        return rows.filter((r) => r.kiosk_code === params[0]).map((r) => ({ ...r }));
      }
      if (params && params[0] !== undefined) {
        return rows.filter((r) => Number(r.tenant_id) === Number(params[0])).map((r) => ({ ...r }));
      }
      return rows.slice();
    }

    if (q.includes("from qr_orders")) {
      const rows = data.qr_orders || [];
      const idParam = params?.[0];
      if (isAggregate(q) && !q.includes("group by")) {
        return [aggregateRow(sql)];
      }
      if (q.includes("session_token") && typeof idParam === "string") {
        return rows.filter((row) => row.session_token === idParam).map((row) => ({ ...row }));
      }
      if (idParam !== undefined && idParam !== null) {
        const found = rows.find((row) => Number(row.id) === Number(idParam));
        return found ? [{ ...found }] : [];
      }
      return rows.map((row) => ({ ...row }));
    }

    if (q.includes("from qr_order_items")) {
      const orderId = Number(params?.[0]);
      return (data.qr_order_items || [])
        .filter((row) => Number(row.order_id) === orderId)
        .map((row) => ({ ...row }));
    }

    if (q.includes("from order_events")) {
      const orderId = Number(params?.[0]);
      return (data.order_events || [])
        .filter((row) => Number(row.order_id) === orderId)
        .map((row) => ({ ...row }));
    }

    if (q.includes("from kiosk_sessions")) {
      const token = params && params[0];
      if (typeof token === "string") {
        const found = data.kiosk_sessions.find((s) => s.session_token === token);
        return found ? [{ ...found }] : [];
      }
      if (token) {
        const found = data.kiosk_sessions.find((s) => Number(s.id) === Number(token));
        return found ? [{ ...found }] : [];
      }
      return data.kiosk_sessions.slice();
    }

    if (q.includes("from guest_sessions")) {
      const token = params && params[0];
      if (q.includes("session_token") && token) {
        const found = data.guest_sessions.find((s) => s.session_token === token);
        return found ? [{ ...found }] : [];
      }
      if (q.includes("id") && token) {
        const found = data.guest_sessions.find((s) => Number(s.id) === Number(token));
        return found ? [{ ...found }] : [];
      }
      return data.guest_sessions.slice();
    }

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

    /* Effective-permission resolution (permission.service.js). These JOINs
     * must be answered with `code` rows, not user rows, or every role resolves
     * zero permissions. */
    if (q.includes("from users u") && q.includes("join user_roles")) {
      // listTenantStaff() also joins user_roles but selects user columns.
      if (!q.includes("p.code")) {
        const tenantId = Number(params?.[0]);
        return data.users
          .filter((u) => Number(u.tenant_id) === tenantId)
          .map((u) => {
            const roleId = (data.user_roles || [])
              .filter((ur) => ur.username === u.username && Number(ur.tenant_id) === tenantId)
              .map((ur) => ur.role_id)[0];
            const role = (data.roles || []).find((r) => r.id === roleId);
            return { username: u.username, name: u.name, role: u.role, role_slug: role?.slug || null };
          });
      }
      const username = String(params?.[0] ?? "").toLowerCase();
      const tenantId = Number(params?.[1]);
      const user = data.users.find(
        (u) => String(u.username).toLowerCase() === username && Number(u.tenant_id) === tenantId
      );
      if (!user) return [];
      const granted = (data.user_roles || [])
        .filter((ur) => ur.username === user.username && Number(ur.tenant_id) === tenantId)
        .map((ur) => ur.role_id);
      const codes = (data.role_permissions || [])
        .filter((rp) => granted.includes(rp.role_id))
        .map((rp) => (data.permissions || []).find((p) => p.id === rp.permission_id)?.code)
        .filter(Boolean);
      return [...new Set(codes)].map((code) => ({ code }));
    }

    if (q.includes("from users u") && q.includes("join user_permissions")) {
      const username = String(params?.[0] ?? "").toLowerCase();
      const tenantId = Number(params?.[1]);
      const codes = (data.user_permissions || [])
        .filter(
          (up) =>
            String(up.username).toLowerCase() === username &&
            Number(up.tenant_id) === tenantId
        )
        .map((up) => (data.permissions || []).find((p) => p.id === up.permission_id)?.code)
        .filter(Boolean);
      return [...new Set(codes)].map((code) => ({ code }));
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
        return found ? [{ ...found }] : [];
      }
      return (data.superadmins || []).slice();
    }

    if (q.includes("from tenants")) {
      const rows = data.tenants || [];
      if (/\bcount\s*\(/.test(q)) {
        const id = Number(params?.[0]);
        return [{ count: rows.filter((row) => Number(row.id) === id).length }];
      }
      if (q.includes("where id = ?") || q.includes("where t.id = ?")) {
        const found = rows.find((row) => Number(row.id) === Number(params?.[0]));
        return found ? [{ ...found }] : [];
      }
      return rows.slice();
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
      const orderId = Number(params?.[0]);
      const rows = data.order_items || [];
      if (!Number.isNaN(orderId)) {
        return rows.filter((row) => Number(row.order_id) === orderId).map((row) => ({ ...row }));
      }
      return rows.map((row) => ({ ...row }));
    }

    if (q.includes("from menus")) {
      const tenantId = Number(params?.[0]);
      return (data.menus || [])
        .filter((row) => tenantId === undefined || Number(row.tenant_id) === tenantId)
        .map((row) => ({ ...row }));
    }

    if (q.includes("from menu_items_map")) {
      const menuId = Number(params?.[1]);
      return (data.menu_items_map || [])
        .filter((row) => Number(row.menu_id) === menuId && Number(row.is_active) === 1)
        .map((mapping) => {
          const item = (data.menu_items || []).find((entry) => entry.id === mapping.menu_item_id) || {};
          const category = (data.categories || []).find((entry) => entry.id === item.category_id);
          return {
            ...mapping,
            title: item.title,
            description: item.description || null,
            image: item.image || null,
            price: item.price || 0,
            tax_id: item.tax_id || null,
            category: item.category ?? item.category_id ?? null,
            category_id: item.category_id ?? null,
            is_enabled: item.is_enabled ?? 1,
            item_is_available: item.is_available ?? 1,
            available_from: item.available_from || null,
            available_to: item.available_to || null,
            available_days: item.available_days || null,
            tax_rate: item.tax_rate || 0,
            tax_type: item.tax_type || "exclusive",
            tax_title: item.tax_title || null,
            category_title: category?.title || item.category_title || null,
          };
        });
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
      if (isAggregate(q) && !q.includes("group by")) {
        return [aggregateRow(sql)];
      }
      return [];
    }

    if (q.includes("from inventory_items")) {
      if (q.includes("group by status")) {
        return [
          { status: "in", count: 1 },
          { status: "low", count: 1 },
        ];
      }
      if (q.includes("from inventory_items")) {
        return data.inventory_items.slice();
      }
      return [];
    }

    if (q.includes("from idle_session_settings")) {
      return [];
    }

    if (q.includes("from two_factor_auth")) {
      const principalType = params?.[0];
      const principalId = params?.[1];
      const tenantId = params?.[2];
      return (data.two_factor_auth || [])
        .filter(
          (row) =>
            String(row.principal_type) === String(principalType) &&
            String(row.principal_id) === String(principalId) &&
            (tenantId === undefined || Number(row.tenant_id) === Number(tenantId))
        )
        .map((row) => ({ ...row }));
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

    // Generic fallback for tables the stub seeds as arrays (suppliers,
    // discounts, payroll runs, etc.). Specialized branches above still win.
    const tableMatch = /\bfrom\s+`?([a-z0-9_]+)`?/i.exec(q);
    if (tableMatch && Array.isArray(data[tableMatch[1]])) {
      return data[tableMatch[1]].slice();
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

      if (table === "account_sessions") {
        data.account_sessions.push({
          id: insertId,
          account_id: params[0],
          refresh_token: params[1],
          device_ip: params[2],
          device_name: params[3],
          device_location: params[4],
          active_tenant_id: params[5],
          expiry: params[6],
          revoked_at: null,
          created_at: new Date(),
        });
      }

      if (table === "kiosk_sessions") {
        // Column order from kiosk.service.createKioskSessionDB().
        data.kiosk_sessions.push({
          id: insertId,
          tenant_id: params[0],
          outlet_id: params[1],
          session_token: params[2],
          device_label: params[3],
          table_ref: params[4],
          cart_payload: [],
          status: "active",
          last_seen_at: new Date(),
          expires_at: params[5],
        });
      }

      if (table === "guest_sessions") {
        // Column order from guest_session.service.createSession().
        data.guest_sessions.push({
          id: insertId,
          tenant_id: params[0],
          table_id: params[1],
          session_token: params[2],
          guest_name: params[3],
          guest_phone: params[4],
          qr_code: params[5],
          device_id: params[6],
          cart_payload: [],
          status: "active",
          last_seen_at: new Date(),
          expires_at: params[7],
        });
      }

      // Generic persistence for tables the stub seeds as arrays. Production
      // SQL has placeholders for these columns; literal-only values (e.g.
      // NOW()/JSON_ARRAY()) are supplied by the shim below when needed.
      const SPECIAL_INSERTS = new Set([
        "refresh_tokens", "invoices", "guest_sessions", "kiosk_sessions", "account_sessions",
      ]);
      if (table && !SPECIAL_INSERTS.has(table) && Array.isArray(data[table])) {
        const columnsMatch = /^insert\s+(?:ignore\s+)?into\s+`?([a-z0-9_]+)`?\s*\(([^)]+)\)/i.exec(sql);
        if (columnsMatch) {
          const columns = columnsMatch[2]
            .split(",")
            .map((column) => column.trim().replace(/`/g, ""))
            .filter(Boolean);
          const row = { id: insertId };
          columns.forEach((column, index) => {
            if (params[index] !== undefined) row[column] = params[index];
          });
          // Literal status values are not in the params array.
          if (table === "payment_refunds" && /'requested'/.test(String(sql))) {
            row.status = "requested";
          }
          if (table === "journal_entries" && /'draft'/.test(String(sql))) {
            row.status = "draft";
            row.fiscal_year_id = params[5];
            row.period = params[6];
            row.total_debit = params[7];
            row.total_credit = params[8];
            row.source_type = params[9];
            row.source_id = params[10];
            row.source_event_key = params[11];
            row.attachment = params[12];
            row.created_by = params[13];
          }
          if (table === "payroll_runs" && /'draft'/.test(String(sql))) {
            row.status = "draft";
            row.notes = params[4];
            row.currency = params[5];
          }
          if (table === "purchase_order_items" && /received_quantity/.test(String(sql))) {
            // Literal 0s for received_quantity / line_total shift the params.
            row.received_quantity = 0;
            row.line_total = 0;
            row.unit_price = params[4];
            row.tax_rate = params[5];
            row.notes = params[6];
          }
          data[table].push(row);
        }
      }

      return { insertId, affectedRows: 1, changedRows: 1 };
    }

    if (q.startsWith("update")) {
      if (q.startsWith("update account_tenants") && q.includes("staff_username")) {
        const hasUsername = typeof params?.[0] === "string";
        const staffUsername = hasUsername ? params[0] : null;
        const accountId = hasUsername ? params[1] : params[0];
        const tenantId = hasUsername ? params[2] : params[1];
        const row = (data.account_tenants || []).find(
          (entry) =>
            Number(entry.account_id) === Number(accountId) &&
            Number(entry.tenant_id) === Number(tenantId)
        );
        if (row) row.staff_username = staffUsername;
        return { affectedRows: 1, changedRows: 1 };
      }
      if (q.startsWith("update suppliers") && q.includes("deleted_at")) {
        const row = (data.suppliers || []).find(
          (entry) => Number(entry.id) === Number(params?.[0])
        );
        if (row) {
          row.deleted_at = new Date();
          row.is_active = 0;
        }
        return { affectedRows: 1, changedRows: 1 };
      }
      // The WHERE id is the second-to-last parameter when the statement also
      // scopes by tenant_id. Matching with params.some() used to let tenant_id
      // (e.g. 2) update an unrelated row with id 2.
      const whereId = q.includes("tenant_id = ?")
        ? params?.[params.length - 2]
        : params?.[params.length - 1];
      if (q.startsWith("update journal_entries") && q.includes("status")) {
        const literalStatus = /status\s*=\s*'([a-z_]+)'/.exec(q)?.[1];
        const status = literalStatus || params?.[0];
        const row = (data.journal_entries || []).find(
          (entry) => Number(whereId) === Number(entry.id)
        );
        if (row && status) row.status = status;
        return { affectedRows: 1, changedRows: 1 };
      }
      if (q.startsWith("update payment_refunds") && q.includes("status")) {
        const status = /status\s*=\s*'([a-z_]+)'/.exec(q)?.[1];
        const row = (data.payment_refunds || []).find(
          (entry) => Number(whereId) === Number(entry.id)
        );
        if (row && status) row.status = status;
        if (row && status === "approved") row.approved_by = params[0];
        if (row && status === "completed") row.completed_by = params[0];
        return { affectedRows: 1, changedRows: 1 };
      }
      if (q.startsWith("update purchase_orders") && q.includes("status")) {
        const row = (data.purchase_orders || []).find((entry) =>
          params.slice(1).some((value) => Number(value) === Number(entry.id))
        );
        if (row) row.status = params[0];
        return { affectedRows: 1, changedRows: 1 };
      }
      if (q.startsWith("update payroll_runs") && q.includes("status =")) {
        const status = /status\s*=\s*'([a-z_]+)'/.exec(q)?.[1];
        const completed = status === "completed";
        const runId = completed ? params?.[5] : params?.[0];
        const row = (data.payroll_runs || []).find(
          (entry) => Number(entry.id) === Number(runId)
        );
        if (row && status) row.status = status;
        if (row && completed) {
          row.employee_count = params?.[0];
          row.gross_total = params?.[1];
          row.deduction_total = params?.[2];
          row.net_total = params?.[3];
          row.processed_by = params?.[4];
        }
        return { affectedRows: 1, changedRows: 1 };
      }
      if (q.startsWith("update inventory_items") && q.includes("quantity")) {
        const row = (data.inventory_items || []).find(
          (entry) =>
            Number(entry.id) === Number(params?.[2]) &&
            (params?.[3] === undefined || Number(entry.tenant_id) === Number(params[3]))
        );
        if (row) {
          row.quantity = params[0];
          row.status = params[1];
        }
        return { affectedRows: 1, changedRows: 1 };
      }
      if (q.startsWith("update guest_sessions")) {
        const session = data.guest_sessions.find(
          (s) => params.some((p) => typeof p === "string" && p === s.session_token)
        );
        if (session) {
          session.last_seen_at = new Date();
          session.expires_at = params[0];
        }
        return { affectedRows: 1, changedRows: 1 };
      }
      if (q.startsWith("update token_sequences") || q.startsWith("update invoice_sequences")) {
        return { affectedRows: 1, changedRows: 1 };
      }
      return { affectedRows: 1, changedRows: 1 };
    }

    if (q.startsWith("delete")) {
      if (q.includes("from discounts") && params?.[0] !== undefined) {
        data.discounts = (data.discounts || []).filter(
          (row) => Number(row.id) !== Number(params[0])
        );
        return { affectedRows: 1 };
      }
      if (q.includes("from suppliers") && params?.[0] !== undefined) {
        data.suppliers = (data.suppliers || []).filter(
          (row) => Number(row.id) !== Number(params[0])
        );
        return { affectedRows: 1 };
      }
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
