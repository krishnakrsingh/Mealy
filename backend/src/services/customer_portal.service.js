/**
 * Customer portal — the self-service API of a customer account.
 *
 * THE ISOLATION RULE
 * ------------------
 * Every read is scoped by the *authenticated* customer account. The account id
 * is never taken from the request; it comes from the session. The rows that
 * belong to a customer (orders, gift cards, reservations, favourites) are then
 * selected through the phone number of THAT account, so customer A can never
 * reach customer B's data — asking for it simply finds nothing (404).
 *
 * The service is built over a pluggable store so the isolation rules can be
 * unit tested against an in-memory store without MySQL.
 */

const { query, queryOne } = require("../db/pool");
const { AppError } = require("../utils/errors");
const money = require("../utils/money");

/**
 * Assert that a resource belongs to the requesting account.
 *
 * The resource is reported as "not found" rather than "forbidden": a customer
 * must not be able to probe the existence of another customer's resource.
 *
 * @param {number} ownerAccountId the account that owns the resource
 * @param {number} requesterAccountId the authenticated account
 * @throws {AppError} 404 when the resource belongs to somebody else
 */
function assertOwnership(ownerAccountId, requesterAccountId) {
  const owner = Number(ownerAccountId);
  const requester = Number(requesterAccountId);
  if (!owner || owner !== requester) {
    throw AppError.notFound("RESOURCE_NOT_FOUND", "Not found");
  }
}

/**
 * The order states a customer sees.
 * @param {object} order
 * @returns {string}
 */
function orderState(order) {
  const status = String(order.status || "").toLowerCase();
  if (status === "completed") return "completed";
  if (status === "cancelled") return "cancelled";
  if (status === "ready") return "ready";
  if (status === "in_preparation" || status === "confirmed") return "in_preparation";
  return "created";
}

/**
 * The totals of an order.
 *
 * The invoice is authoritative when it exists; otherwise the item lines are
 * summed. Everything is returned in minor units.
 *
 * @param {object} order
 * @param {Array<object>} items
 * @param {object|null} invoice
 * @returns {{subtotal_minor:number, tax_minor:number, discount_minor:number, total_minor:number, currency:string}}
 */
function summarizeTotals(order = {}, items = [], invoice = null) {
  const currency = (invoice && invoice.currency) || order.currency || "INR";

  if (invoice) {
    const subtotal = money.toMinor(invoice.subtotal ?? invoice.sub_total ?? 0, currency);
    const tax = money.toMinor(invoice.tax ?? invoice.tax_total ?? 0, currency);
    const discount = money.toMinor(invoice.discount ?? invoice.discount_total ?? 0, currency);
    const total = money.toMinor(invoice.total ?? 0, currency);
    return {
      subtotal_minor: subtotal,
      tax_minor: tax,
      discount_minor: discount,
      total_minor: total,
      currency,
    };
  }

  let subtotal = 0;
  for (const item of items) {
    const quantity = Number(item.quantity || 0);
    // `price_minor` is already in minor units; `price` is a major amount.
    const price =
      item.price_minor !== undefined && item.price_minor !== null
        ? Math.round(Number(item.price_minor) || 0)
        : money.toMinor(item.price || 0, currency);
    const addons = Array.isArray(item.addons) ? item.addons : [];
    const addonTotal = addons.reduce((sum, addon) => {
      if (addon.price_minor !== undefined && addon.price_minor !== null) {
        return sum + Math.round(Number(addon.price_minor) || 0);
      }
      return sum + money.toMinor(addon.price || 0, currency);
    }, 0);
    subtotal += (price + addonTotal) * quantity;
  }

  const tax = items.reduce((sum, item) => {
    if (item.tax_minor !== undefined && item.tax_minor !== null) {
      return sum + Math.round(Number(item.tax_minor) || 0);
    }
    return sum + money.toMinor(item.tax_amount || 0, currency);
  }, 0);

  return {
    subtotal_minor: subtotal,
    tax_minor: tax,
    discount_minor: 0,
    total_minor: subtotal + tax,
    currency,
  };
}

/* -------------------------------------------------------------------------- */
/* The MySQL store                                                              */
/* -------------------------------------------------------------------------- */

function createDbStore() {
  return {
    async getAccount(tenantId, accountId) {
      return queryOne(
        `SELECT id, tenant_id, email, phone, name, email_verified_at, status,
                loyalty_membership_id, created_at
           FROM customer_accounts
          WHERE id = ? AND tenant_id = ?
          LIMIT 1`,
        [Number(accountId), Number(tenantId)]
      );
    },

    async listOrders(tenantId, phone, filters = {}) {
      const page = Math.max(1, Number(filters.page || 1));
      const perPage = Math.min(50, Math.max(1, Number(filters.perPage || 10)));
      const offset = (page - 1) * perPage;

      const orders = await query(
        `SELECT id, date, token_no, status, payment_status, order_type, delivery_type,
                invoice_id, table_id, outlet_id, source, customer_id
           FROM orders
          WHERE tenant_id = ? AND customer_id = ?
          ORDER BY id DESC
          LIMIT ? OFFSET ?`,
        [Number(tenantId), String(phone), perPage, offset]
      );

      const total = await queryOne(
        `SELECT COUNT(*) AS total FROM orders WHERE tenant_id = ? AND customer_id = ?`,
        [Number(tenantId), String(phone)]
      );

      return {
        orders,
        pagination: {
          page,
          perPage,
          total: Number(total?.total || 0),
          totalPages: Math.ceil(Number(total?.total || 0) / perPage),
        },
      };
    },

    async findOrder(tenantId, phone, orderId) {
      return queryOne(
        `SELECT id, date, token_no, status, payment_status, order_type, delivery_type,
                invoice_id, table_id, outlet_id, source, customer_id, notes
           FROM orders
          WHERE tenant_id = ? AND customer_id = ? AND id = ?
          LIMIT 1`,
        [Number(tenantId), String(phone), Number(orderId)]
      );
    },

    async listOrderItems(tenantId, orderId) {
      return query(
        `SELECT oi.id, oi.item_id, oi.variant_id, oi.quantity, oi.price, oi.notes,
                oi.tax_amount, oi.status, mi.title, miv.title AS variant_title
           FROM order_items oi
           LEFT JOIN menu_items mi ON mi.id = oi.item_id AND mi.tenant_id = oi.tenant_id
           LEFT JOIN menu_item_variants miv ON miv.id = oi.variant_id AND miv.tenant_id = oi.tenant_id
          WHERE oi.tenant_id = ? AND oi.order_id = ?
          ORDER BY oi.id ASC`,
        [Number(tenantId), Number(orderId)]
      );
    },

    async getInvoice(tenantId, invoiceId) {
      if (!invoiceId) return null;
      return queryOne(
        `SELECT id, sub_total, tax_total, total, discount_total, tip_total, service_charge_total, status
           FROM invoices
          WHERE id = ? AND tenant_id = ?
          LIMIT 1`,
        [Number(invoiceId), Number(tenantId)]
      );
    },

    async listGiftCards(tenantId, phone) {
      return query(
        `SELECT id, card_number, balance, initial_balance, currency, status, expires_at, activated_at
           FROM gift_cards
          WHERE tenant_id = ? AND customer_phone = ?
          ORDER BY id DESC`,
        [Number(tenantId), String(phone)]
      );
    },

    async listLoyaltyMembership(tenantId, phone) {
      return queryOne(
        `SELECT id, points_balance, stamps_balance, lifetime_points, loyalty_tier_id,
                referral_code, card_token, status, joined_at
           FROM loyalty_memberships
          WHERE tenant_id = ? AND phone = ?
          LIMIT 1`,
        [Number(tenantId), String(phone)]
      );
    },

    async listTiers(tenantId) {
      return query(
        `SELECT id, name, min_lifetime_points, earn_multiplier, redeem_rate
           FROM loyalty_tiers
          WHERE tenant_id = ?
          ORDER BY min_lifetime_points ASC`,
        [Number(tenantId)]
      );
    },

    async listFavourites(tenantId, accountId) {
      return query(
        `SELECT cf.id, cf.menu_item_id, cf.created_at, mi.title, mi.price, mi.is_active
           FROM customer_favourites cf
           LEFT JOIN menu_items mi ON mi.id = cf.menu_item_id AND mi.tenant_id = cf.tenant_id
          WHERE cf.tenant_id = ? AND cf.customer_account_id = ?
          ORDER BY cf.id DESC`,
        [Number(tenantId), Number(accountId)]
      );
    },

    async addFavourite(tenantId, accountId, menuItemId) {
      await query(
        `INSERT INTO customer_favourites (tenant_id, customer_account_id, menu_item_id, created_at)
         VALUES (?, ?, ?, NOW())
         ON DUPLICATE KEY UPDATE created_at = created_at`,
        [Number(tenantId), Number(accountId), Number(menuItemId)]
      );
      return true;
    },

    async removeFavourite(tenantId, accountId, menuItemId) {
      const result = await query(
        `DELETE FROM customer_favourites
          WHERE tenant_id = ? AND customer_account_id = ? AND menu_item_id = ?`,
        [Number(tenantId), Number(accountId), Number(menuItemId)]
      );
      return Number(result?.affectedRows || 0) > 0;
    },

    async listReservations(tenantId, phone) {
      return query(
        `SELECT id, booking_date, booking_time, people_count, status, table_id, outlet_id,
                unique_code, created_at
           FROM reservations
          WHERE tenant_id = ? AND (customer_id = ? OR guest_email = ?)
          ORDER BY id DESC`,
        [Number(tenantId), String(phone), String(phone)]
      );
    },
  };
}

/* -------------------------------------------------------------------------- */
/* The portal service                                                           */
/* -------------------------------------------------------------------------- */

/**
 * Build the portal service over a store.
 *
 * Store contract:
 *   getAccount(tenantId, accountId)          -> account|null
 *   listOrders(tenantId, phone, filters)     -> { orders, pagination }
 *   findOrder(tenantId, phone, orderId)      -> order|null
 *   listOrderItems(tenantId, orderId)        -> items[]
 *   getInvoice(tenantId, invoiceId)          -> invoice|null
 *   listGiftCards(tenantId, phone)           -> cards[]
 *   listLoyaltyMembership(tenantId, phone)   -> membership|null
 *   listTiers(tenantId)                      -> tiers[]
 *   listFavourites(tenantId, accountId)      -> rows[]
 *   addFavourite(tenantId, accountId, item)  -> void
 *   removeFavourite(tenantId, accountId, i)  -> boolean
 *   listReservations(tenantId, phone)         -> rows[]
 *
 * @param {{store:object}} options
 */
function createPortalService({ store }) {
  if (!store) throw new Error("createPortalService requires a store");

  /**
   * The account of the authenticated caller.
   * @param {{tenantId:number, accountId:number}} ctx
   */
  async function requireAccount(ctx = {}) {
    const tenantId = Number(ctx.tenantId);
    const accountId = Number(ctx.accountId);
    if (!tenantId || !accountId) {
      throw AppError.unauthorized("CUSTOMER_AUTH_REQUIRED", "Please sign in");
    }
    const account = await store.getAccount(tenantId, accountId);
    if (!account) {
      throw AppError.unauthorized("ACCOUNT_NOT_FOUND", "Your account no longer exists");
    }
    return account;
  }

  /**
   * The profile of the signed-in customer: the account, the loyalty balance
   * and tier, and the gift cards.
   * @param {object} ctx
   */
  async function getProfile(ctx) {
    const account = await requireAccount(ctx);

    const membership = account.phone
      ? await store.listLoyaltyMembership(Number(ctx.tenantId), account.phone)
      : null;

    let tier = null;
    if (membership) {
      const tiers = await store.listTiers(Number(ctx.tenantId));
      const lifetime = Number(membership.lifetime_points || 0);
      tier =
        tiers
          .filter((t) => lifetime >= Number(t.min_lifetime_points || 0))
          .sort((a, b) => Number(a.min_lifetime_points || 0) - Number(b.min_lifetime_points || 0))
          .pop() || null;
    }

    const cards = account.phone
      ? await store.listGiftCards(Number(ctx.tenantId), account.phone)
      : [];

    return {
      account: {
        id: Number(account.id),
        name: account.name || null,
        email: account.email || null,
        phone: account.phone || null,
        status: account.status,
        email_verified: Boolean(account.email_verified_at),
        created_at: account.created_at,
      },
      loyalty: membership
        ? {
            membership_id: Number(membership.id),
            points: Number(membership.points_balance || 0),
            stamps: Number(membership.stamps_balance || 0),
            lifetime_points: Number(membership.lifetime_points || 0),
            referral_code: membership.referral_code || null,
            tier: tier ? { id: Number(tier.id), name: tier.name } : null,
          }
        : null,
      gift_cards: cards.map((card) => ({
        id: Number(card.id),
        card_number: card.card_number,
        balance_minor: money.toMinor(card.balance || 0),
        balance: money.format(money.toMinor(card.balance || 0), card.currency || "INR"),
        currency: card.currency || "INR",
        status: card.status,
        expires_at: card.expires_at,
      })),
    };
  }

  /**
   * The order history of the signed-in customer.
   * @param {object} ctx
   * @param {{page?:number, perPage?:number}} [filters]
   */
  async function listOrders(ctx, filters = {}) {
    const account = await requireAccount(ctx);
    if (!account.phone) return { orders: [], pagination: { page: 1, perPage: 10, total: 0, totalPages: 0 } };

    const page = Math.max(1, Number(filters.page || 1));
    const perPage = Math.min(50, Math.max(1, Number(filters.perPage || 10)));

    const result = await store.listOrders(Number(ctx.tenantId), account.phone, { page, perPage });
    const orders = result.orders || [];

    const items = orders.length
      ? await Promise.all(
          orders.map((order) => store.listOrderItems(Number(ctx.tenantId), order.id))
        )
      : [];

    const invoices = orders.length
      ? await Promise.all(
          orders.map((order) => store.getInvoice(Number(ctx.tenantId), order.invoice_id))
        )
      : [];

    const rows = orders.map((order, index) => {
      const orderItems = (items[index] || []).map((item) => ({
        id: Number(item.id),
        title: item.title || "Item",
        variant: item.variant_title || null,
        quantity: Number(item.quantity || 0),
        price_minor: money.toMinor(item.price || 0),
        notes: item.notes || null,
        status: item.status || null,
      }));
      const totals = summarizeTotals(order, orderItems, invoices[index]);

      return {
        id: Number(order.id),
        token_no: order.token_no === null ? null : Number(order.token_no),
        date: order.date,
        status: order.status,
        state: orderState(order),
        payment_status: order.payment_status,
        order_type: order.order_type || null,
        delivery_type: order.delivery_type || null,
        table_id: order.table_id === null ? null : Number(order.table_id),
        outlet_id: order.outlet_id === null ? null : Number(order.outlet_id),
        items: orderItems,
        totals: {
          ...totals,
          total: money.format(totals.total_minor, totals.currency),
        },
      };
    });

    return { orders: rows, pagination: result.pagination };
  }

  /**
   * A single order of the signed-in customer.
   *
   * An order that belongs to somebody else is reported as "not found".
   *
   * @param {object} ctx
   * @param {number} orderId
   */
  async function getOrder(ctx, orderId) {
    const account = await requireAccount(ctx);
    if (!account.phone) {
      throw AppError.notFound("ORDER_NOT_FOUND", "Order not found");
    }

    const order = await store.findOrder(Number(ctx.tenantId), account.phone, Number(orderId));
    if (!order) {
      throw AppError.notFound("ORDER_NOT_FOUND", "Order not found");
    }

    const rawItems = await store.listOrderItems(Number(ctx.tenantId), order.id);
    const invoice = await store.getInvoice(Number(ctx.tenantId), order.invoice_id);

    const items = rawItems.map((item) => ({
      id: Number(item.id),
      title: item.title || "Item",
      variant: item.variant_title || null,
      quantity: Number(item.quantity || 0),
      price_minor: money.toMinor(item.price || 0),
      notes: item.notes || null,
      status: item.status || null,
    }));

    const totals = summarizeTotals(order, items, invoice);

    return {
      id: Number(order.id),
      token_no: order.token_no === null ? null : Number(order.token_no),
      date: order.date,
      status: order.status,
      state: orderState(order),
      payment_status: order.payment_status,
      order_type: order.order_type || null,
      delivery_type: order.delivery_type || null,
      items,
      totals: { ...totals, total: money.format(totals.total_minor, totals.currency) },
    };
  }

  /**
   * The gift cards of the signed-in customer.
   * @param {object} ctx
   */
  async function listGiftCards(ctx) {
    const account = await requireAccount(ctx);
    if (!account.phone) return [];
    const cards = await store.listGiftCards(Number(ctx.tenantId), account.phone);
    return cards.map((card) => ({
      id: Number(card.id),
      card_number: card.card_number,
      balance_minor: money.toMinor(card.balance || 0),
      balance: money.format(money.toMinor(card.balance || 0), card.currency || "INR"),
      currency: card.currency || "INR",
      status: card.status,
      expires_at: card.expires_at,
      activated_at: card.activated_at,
    }));
  }

  /**
   * The favourites of the signed-in customer.
   * @param {object} ctx
   */
  async function listFavourites(ctx) {
    await requireAccount(ctx);
    const rows = await store.listFavourites(Number(ctx.tenantId), Number(ctx.accountId));
    return rows.map((row) => ({
      id: Number(row.id),
      menu_item_id: Number(row.menu_item_id),
      title: row.title || null,
      price_minor: money.toMinor(row.price || 0),
      is_active: row.is_active === undefined ? null : Boolean(row.is_active),
      created_at: row.created_at,
    }));
  }

  /**
   * Add a favourite.
   * @param {object} ctx
   * @param {number} menuItemId
   */
  async function addFavourite(ctx, menuItemId) {
    await requireAccount(ctx);
    await store.addFavourite(Number(ctx.tenantId), Number(ctx.accountId), Number(menuItemId));
    return { added: true, menu_item_id: Number(menuItemId) };
  }

  /**
   * Remove a favourite.
   * @param {object} ctx
   * @param {number} menuItemId
   */
  async function removeFavourite(ctx, menuItemId) {
    await requireAccount(ctx);
    const removed = await store.removeFavourite(
      Number(ctx.tenantId),
      Number(ctx.accountId),
      Number(menuItemId)
    );
    if (!removed) {
      throw AppError.notFound("FAVOURITE_NOT_FOUND", "Favourite not found");
    }
    return { removed: true, menu_item_id: Number(menuItemId) };
  }

  /**
   * The reservation history of the signed-in customer.
   * @param {object} ctx
   */
  async function listReservations(ctx) {
    const account = await requireAccount(ctx);
    if (!account.phone) return [];
    const rows = await store.listReservations(Number(ctx.tenantId), account.phone);
    return rows.map((row) => ({
      id: Number(row.id),
      booking_date: row.booking_date,
      booking_time: row.booking_time,
      people_count: Number(row.people_count || 0),
      status: row.status,
      table_id: row.table_id === null ? null : Number(row.table_id),
      outlet_id: row.outlet_id === null ? null : Number(row.outlet_id),
      code: row.unique_code || null,
      created_at: row.created_at,
    }));
  }

  return {
    requireAccount,
    getProfile,
    listOrders,
    getOrder,
    listGiftCards,
    listFavourites,
    addFavourite,
    removeFavourite,
    listReservations,
  };
}

let defaultService = null;

/**
 * The portal service backed by MySQL.
 * @returns {ReturnType<typeof createPortalService>}
 */
function getDefaultPortalService() {
  if (!defaultService) defaultService = createPortalService({ store: createDbStore() });
  return defaultService;
}

module.exports = {
  assertOwnership,
  orderState,
  summarizeTotals,
  createDbStore,
  createPortalService,
  getDefaultPortalService,
};
