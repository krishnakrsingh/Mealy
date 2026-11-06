/**
 * An in-memory adapter of the sync protocol.
 *
 * The protocol services (`sync.service.js`, `branch_sync.service.js`) are
 * written against an adapter, so the whole protocol can be exercised without
 * a database. The adapter reproduces the guarantees the MySQL schema gives:
 *
 *   - `(tenant_id, client_request_id)` is unique on `orders` — a replayed
 *     sale never creates a second order;
 *   - `(tenant_id, operation_id)` is unique on `sync_operations` — an
 *     operation is applied at most once;
 *   - `(tenant_id, order_id)` is unique on `sync_order_locks` — an order has
 *     exactly one owner terminal.
 */

/**
 * Build a fresh adapter.
 *
 * @param {object} [options]
 * @param {object} [options.orders]   seed orders {id, ...}
 * @param {object} [options.snapshot]  seed master data {table: [rows]}
 * @param {object} [options.paymentMethods] {id: method_type}
 * @param {number} [options.now]       the clock (ms)
 */
function createMemoryAdapter(options = {}) {
  const now = options.now || 1700000000000;

  const state = {
    orders: new Map(),
    orderSequence: 0,
    invoices: new Map(),
    invoiceSequence: 0,
    payments: [],
    paymentSequence: 0,
    locks: new Map(),
    operations: new Map(),
    conflicts: [],
    events: [],
    eventSequence: 0,
    terminals: new Map(),
    counters: new Map(),
    reservations: new Map(),
    snapshot: options.snapshot || {},
    paymentMethods: options.paymentMethods || { 1: "cash", 2: "card", 3: "upi" },
    branchChanges: new Map(),
    branchCursors: new Map(),
    branchSequence: 0,
    branches: options.branches || new Map([[1, { id: 1, name: "Main Street", code: "MAIN" }]]),
    calls: [],
  };

  for (const order of options.orders || []) {
    state.orders.set(Number(order.id), {
      status: "created",
      payment_status: "pending",
      sync_version: 0,
      owner_terminal_id: null,
      invoice_id: null,
      ...order,
    });
    state.orderSequence = Math.max(state.orderSequence, Number(order.id));
  }

  const record = (name, detail) => state.calls.push({ name, detail });

  return {
    state,

    /* ---------------- terminals ---------------- */

    async registerTerminal(tenantId, terminal) {
      record("registerTerminal", terminal);
      const existing = state.terminals.get(terminal.terminal_id) || {
        terminal_id: terminal.terminal_id,
        label: null,
        outlet_id: null,
        status: "active",
        last_cursor: 0,
        last_heartbeat_at: null,
        created_at: new Date(now).toISOString(),
      };
      const merged = {
        ...existing,
        label: terminal.label ?? existing.label,
        outlet_id: terminal.outlet_id ?? existing.outlet_id,
        last_cursor: terminal.last_cursor ?? existing.last_cursor,
        last_heartbeat_at: terminal.heartbeat_at ?? existing.last_heartbeat_at,
      };
      state.terminals.set(terminal.terminal_id, merged);
      return merged;
    },

    async getTerminal(tenantId, terminalId) {
      return state.terminals.get(terminalId) || null;
    },

    async touchTerminal(tenantId, terminalId, extra = {}) {
      let terminal = state.terminals.get(terminalId);
      if (!terminal) {
        terminal = {
          terminal_id: terminalId,
          label: null,
          outlet_id: null,
          status: "active",
          last_cursor: 0,
          last_heartbeat_at: null,
          created_at: new Date(now).toISOString(),
        };
        state.terminals.set(terminalId, terminal);
      }
      if (extra.heartbeat_at) terminal.last_heartbeat_at = extra.heartbeat_at;
      if (extra.cursor !== null && extra.cursor !== undefined) {
        terminal.last_cursor = Math.max(terminal.last_cursor, Number(extra.cursor) || 0);
      }
    },

    async setTerminalCursor(tenantId, terminalId, cursor) {
      const terminal = state.terminals.get(terminalId);
      if (!terminal) return;
      terminal.last_cursor = Math.max(terminal.last_cursor, Number(cursor) || 0);
    },

    async getHighWatermark() {
      return state.eventSequence;
    },

    /* ---------------- the changefeed ---------------- */

    async appendEvent(tenantId, event) {
      state.eventSequence += 1;
      const stored = {
        cursor: state.eventSequence,
        entity_type: event.entity_type,
        entity_id: String(event.entity_id),
        operation: event.operation,
        payload: event.payload ?? null,
        origin_terminal_id: event.origin_terminal_id ?? null,
        created_at: new Date(now).toISOString(),
      };
      state.events.push(stored);
      return stored;
    },

    async listEvents(tenantId, cursor, limit) {
      return state.events
        .filter((event) => event.cursor > (Number(cursor) || 0))
        .slice(0, Number(limit) || 200)
        .map((event) => ({ ...event }));
    },

    /* ---------------- the operation ledger ---------------- */

    async findOperation(tenantId, operationId) {
      return state.operations.get(operationId) || null;
    },

    async saveOperation(tenantId, operation) {
      state.operations.set(operation.operation_id, { ...operation });
    },

    async saveConflict(tenantId, conflict) {
      state.conflicts.push({ ...conflict, resolved: false });
    },

    async listConflicts(tenantId, filters = {}) {
      return state.conflicts.filter((conflict) => !conflict.resolved).slice(-50);
    },

    /* ---------------- the owner terminal ---------------- */

    async getOrderLock(tenantId, orderId) {
      return state.locks.get(Number(orderId)) || null;
    },

    async setOrderLock(tenantId, lock) {
      state.locks.set(Number(lock.order_id), {
        order_id: Number(lock.order_id),
        terminal_id: lock.terminal_id,
        version: Number(lock.version || 1),
        heartbeat_at: lock.heartbeat_at || new Date(now).toISOString(),
        reason: lock.reason || null,
      });
      const order = state.orders.get(Number(lock.order_id));
      if (order) order.owner_terminal_id = lock.terminal_id;
    },

    async deleteOrderLock(tenantId, orderId) {
      state.locks.delete(Number(orderId));
      const order = state.orders.get(Number(orderId));
      if (order) order.owner_terminal_id = null;
    },

    async bumpOrderVersion(tenantId, orderId, delta = 1) {
      const order = state.orders.get(Number(orderId));
      if (!order) return;
      order.sync_version = Number(order.sync_version || 0) + Number(delta || 1);
    },

    /* ---------------- the order state ---------------- */

    async getOrderState(tenantId, orderId) {
      const order = state.orders.get(Number(orderId));
      if (!order) return null;

      const invoice = order.invoice_id ? state.invoices.get(Number(order.invoice_id)) : null;
      const captured = state.payments.filter(
        (payment) =>
          payment.order_id === Number(orderId) &&
          ["captured", "settled", "authorized"].includes(payment.status)
      );
      const capturedMinor = captured.reduce(
        (sum, payment) => sum + Math.round(Number(payment.amount) * 100),
        0
      );
      const invoiceTotalMinor = invoice ? Math.round(Number(invoice.total) * 100) : 0;

      return {
        order: {
          id: Number(order.id),
          status: order.status,
          payment_status: order.payment_status,
          sync_version: Number(order.sync_version || 0),
          owner_terminal_id: order.owner_terminal_id || null,
          invoice_id: order.invoice_id || null,
        },
        invoice: invoice
          ? {
              id: invoice.id,
              total_minor: invoiceTotalMinor,
              paid_minor: Math.round(Number(invoice.paid_amount || 0) * 100),
              status: invoice.status,
            }
          : null,
        captured_minor: capturedMinor,
        has_captured_payments: captured.length > 0,
        invoice_settled:
          !!invoice && (invoice.status === "paid" || capturedMinor >= invoiceTotalMinor),
      };
    },

    async getPaymentMethodTypes(tenantId, methodIds) {
      const out = {};
      for (const id of methodIds || []) {
        if (id === null || id === undefined) continue;
        const type = state.paymentMethods[String(id)];
        if (type) out[String(id)] = type;
      }
      return out;
    },

    /* ---------------- the domain operations ---------------- */

    /**
     * The memory adapter reproduces the unique key on
     * `(tenant_id, client_request_id)`: a replay returns the original order.
     */
    async createOrder(tenantId, checkout = {}) {
      record("createOrder", checkout);
      const clientRequestId = checkout.client_request_id || null;

      if (clientRequestId) {
        for (const order of state.orders.values()) {
          if (order.client_request_id === clientRequestId) {
            return {
              idempotent: true,
              orderId: order.id,
              invoiceId: order.invoice_id,
              billNumber: order.bill_number ?? null,
              totals: order.totals ?? null,
            };
          }
        }
      }

      state.orderSequence += 1;
      state.invoiceSequence += 1;
      const orderId = state.orderSequence;
      const invoiceId = state.invoiceSequence;

      state.invoices.set(invoiceId, {
        id: invoiceId,
        total: (checkout.totals?.total_minor || 0) / 100,
        paid_amount: 0,
        status: "open",
      });

      state.orders.set(orderId, {
        id: orderId,
        client_request_id: clientRequestId,
        invoice_id: invoiceId,
        status: "created",
        payment_status: "pending",
        sync_version: 0,
        owner_terminal_id: null,
        bill_number: `B${invoiceId}`,
        totals: checkout.totals || null,
      });

      return {
        idempotent: false,
        orderId,
        invoiceId,
        billNumber: `B${invoiceId}`,
        totals: checkout.totals || null,
      };
    },

    async capturePayment(tenantId, payload = {}) {
      record("capturePayment", payload);
      const idempotencyKey = payload.idempotency_key || null;

      if (idempotencyKey) {
        const existing = state.payments.find(
          (payment) => payment.idempotency_key === idempotencyKey
        );
        if (existing) return { payment: existing, idempotent: true };
      }

      state.paymentSequence += 1;
      const payment = {
        id: state.paymentSequence,
        invoice_id: payload.invoice_id ?? null,
        order_id: payload.order_id ?? null,
        amount: (Number(payload.amount_minor) || 0) / 100,
        tip_amount: (Number(payload.tip_minor) || 0) / 100,
        status: "captured",
        idempotency_key: idempotencyKey,
      };
      state.payments.push(payment);

      const invoice = state.invoices.get(Number(payload.invoice_id));
      if (invoice) {
        invoice.paid_amount = Number(invoice.paid_amount || 0) + Number(payment.amount);
        invoice.status = invoice.paid_amount >= invoice.total ? "paid" : "partially_paid";
      }
      const order = state.orders.get(Number(payload.order_id));
      if (order) order.payment_status = "paid";

      return { payment, idempotent: false };
    },

    async setOrderStatus(tenantId, payload = {}) {
      const order = state.orders.get(Number(payload.order_id));
      if (!order) return null;
      order.status = payload.status;
      return order;
    },

    async voidOrder(tenantId, payload = {}) {
      record("voidOrder", payload);
      const order = state.orders.get(Number(payload.order_id));
      if (order) order.status = "cancelled";
    },

    async voidOrderItem(tenantId, payload = {}) {
      record("voidOrderItem", payload);
    },

    /* ---------------- the reserved numbers ---------------- */

    async getNumberReservation(tenantId, reservationId) {
      return state.reservations.get(reservationId) || null;
    },

    async saveNumberReservation(tenantId, reservation) {
      state.reservations.set(reservation.reservation_id, { ...reservation });
    },

    async nextNumberRange(tenantId, { series, scope_id: scopeId, count }) {
      const key = `${series}:${scopeId || ""}`;
      const start = (state.counters.get(key) || 0) + 1;
      const end = start + Number(count) - 1;
      state.counters.set(key, end);
      return { start, end };
    },

    /* ---------------- the master data ---------------- */

    async getSnapshotRows(tenantId, table, { after_id: afterId, limit }) {
      const rows = state.snapshot[table] || [];
      return rows.filter((row) => Number(row.id) > (Number(afterId) || 0)).slice(0, limit);
    },

    /* ---------------- branch sync ---------------- */

    async getBranch(tenantId, branchId) {
      return state.branches.get(Number(branchId)) || null;
    },

    async nextBranchCursor(tenantId) {
      state.branchSequence += 1;
      return state.branchSequence;
    },

    async findBranchChange(tenantId, branchId, { table, record_id: recordId, source_cursor: sourceCursor }) {
      const list = state.branchChanges.get(`${branchId}:${table}`) || [];
      return (
        list.find(
          (change) =>
            change.record_id === recordId &&
            Number(change.source_cursor || 0) === Number(sourceCursor || 0)
        ) || null
      );
    },

    async saveBranchChange(tenantId, change) {
      const key = `${change.branch_id}:${change.table}`;
      const list = state.branchChanges.get(key) || [];
      list.push({ ...change });
      state.branchChanges.set(key, list);
    },

    async setBranchCursor(tenantId, branchId, table, cursor) {
      const key = `${branchId}:${table}`;
      state.branchCursors.set(key, Math.max(state.branchCursors.get(key) || 0, Number(cursor) || 0));
    },

    async getBranchCursor(tenantId, branchId, table) {
      return { cursor: state.branchCursors.get(`${branchId}:${table}`) || 0 };
    },

    async listBranchCursors(tenantId, branchId) {
      const out = [];
      for (const [key, cursor] of state.branchCursors.entries()) {
        const [branch, table] = key.split(":");
        if (Number(branch) !== Number(branchId)) continue;
        out.push({ table_name: table, cursor });
      }
      return out;
    },

    async listBranchChanges(tenantId, branchId, table, cursor, limit) {
      const list = state.branchChanges.get(`${branchId}:${table}`) || [];
      return list
        .filter((change) => Number(change.cursor) > (Number(cursor) || 0))
        .slice(0, Number(limit) || 200)
        .map((change) => ({ ...change }));
    },

    async getBranchHighWatermark(tenantId, branchId, table) {
      const rows = table
        ? state.branchChanges.get(`${branchId}:${table}`) || []
        : [...state.branchChanges.values()].flat();
      return rows.reduce((max, change) => Math.max(max, Number(change.cursor) || 0), 0);
    },
  };
}

module.exports = { createMemoryAdapter };
