"use strict";
/**
 * MySQL-backed adapter for the offline POS sync protocol.
 * Extracted from ../sync.service.js (no logic change).
 */
const { AppError } = require("../../utils/errors");
const { PROTOCOL_VERSION, SCHEMA_VERSION, ORDER_STATUSES } = require("./pure");

function createMysqlAdapter(options = {}) {
  let poolModule = options.pool || null;
  function pool() {
    if (!poolModule) poolModule = require("../db/pool");
    return poolModule;
  }

  let posService = null;
  function pos() {
    if (!posService) posService = require("./pos.service");
    return posService;
  }

  let paymentService = null;
  function payments() {
    if (!paymentService) paymentService = require("./payment.service");
    return paymentService;
  }

  let voidService = null;
  function voids() {
    if (!voidService) voidService = require("./void.service");
    return voidService;
  }

  return {
    /* ---------------- terminals ---------------- */

    async registerTerminal(tenantId, terminal) {
      const { query, queryOne } = pool();
      await query(
        `INSERT INTO sync_terminals
           (tenant_id, terminal_id, label, outlet_id, protocol_version, schema_version,
            status, last_cursor, last_heartbeat_at, metadata)
         VALUES (?, ?, ?, ?, ?, ?, 'active', ?, ?, ?)
         ON DUPLICATE KEY UPDATE label = VALUES(label),
                                 outlet_id = VALUES(outlet_id),
                                 protocol_version = VALUES(protocol_version),
                                 schema_version = VALUES(schema_version),
                                 status = 'active',
                                 last_cursor = GREATEST(last_cursor, VALUES(last_cursor)),
                                 last_heartbeat_at = VALUES(last_heartbeat_at),
                                 metadata = VALUES(metadata)`,
        [
          tenantId,
          terminal.terminal_id,
          terminal.label ?? null,
          terminal.outlet_id ?? null,
          Number(terminal.protocol_version || PROTOCOL_VERSION),
          Number(terminal.schema_version || SCHEMA_VERSION),
          Number(terminal.last_cursor || 0),
          terminal.heartbeat_at ?? null,
          terminal.metadata === null || terminal.metadata === undefined
            ? null
            : JSON.stringify(terminal.metadata),
        ]
      );
      const row = await queryOne(
        `SELECT * FROM sync_terminals WHERE tenant_id = ? AND terminal_id = ? LIMIT 1`,
        [tenantId, terminal.terminal_id]
      );
      return row || terminal;
    },

    async getTerminal(tenantId, terminalId) {
      const { queryOne } = pool();
      return queryOne(
        `SELECT * FROM sync_terminals WHERE tenant_id = ? AND terminal_id = ? LIMIT 1`,
        [tenantId, terminalId]
      );
    },

    async touchTerminal(tenantId, terminalId, extra = {}) {
      const { query } = pool();
      await query(
        `INSERT INTO sync_terminals (tenant_id, terminal_id, last_heartbeat_at, last_cursor)
         VALUES (?, ?, COALESCE(?, NOW()), COALESCE(?, 0))
         ON DUPLICATE KEY UPDATE last_heartbeat_at = COALESCE(VALUES(last_heartbeat_at), last_heartbeat_at),
                                 last_cursor = GREATEST(last_cursor, COALESCE(VALUES(last_cursor), 0))`,
        [
          tenantId,
          terminalId,
          extra.heartbeat_at ?? null,
          extra.cursor ?? null,
        ]
      );
    },

    async setTerminalCursor(tenantId, terminalId, cursor) {
      const { query } = pool();
      await query(
        `UPDATE sync_terminals
            SET last_cursor = GREATEST(last_cursor, ?), last_heartbeat_at = NOW()
          WHERE tenant_id = ? AND terminal_id = ?`,
        [Number(cursor) || 0, tenantId, terminalId]
      );
    },

    async getHighWatermark(tenantId) {
      return cursors.getHighWatermarkDB(tenantId, cursors.SEQUENCES.EVENT);
    },

    /* ---------------- the changefeed ---------------- */

    async appendEvent(tenantId, event) {
      return cursors.appendEventDB(tenantId, event);
    },

    async listEvents(tenantId, cursor, limit) {
      return cursors.listEventsDB(tenantId, cursor, limit);
    },

    /* ---------------- the operation ledger ---------------- */

    async findOperation(tenantId, operationId) {
      const { queryOne } = pool();
      const row = await queryOne(
        `SELECT * FROM sync_operations WHERE tenant_id = ? AND operation_id = ? LIMIT 1`,
        [tenantId, operationId]
      );
      if (!row) return null;
      return { ...row, result: cursors.parseJson(row.result) };
    },

    async saveOperation(tenantId, operation) {
      const { query } = pool();
      await query(
        `INSERT INTO sync_operations
           (tenant_id, operation_id, terminal_id, operation_type, aggregate_type, aggregate_id,
            expected_version, sequence_no, payload_hash, payload, status, result)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE status = VALUES(status), result = VALUES(result)`,
        [
          tenantId,
          operation.operation_id,
          operation.terminal_id,
          operation.operation_type,
          operation.aggregate_type ?? null,
          operation.aggregate_id ?? null,
          operation.expected_version ?? null,
          operation.sequence_no ?? null,
          operation.payload_hash ?? null,
          operation.payload === undefined ? null : JSON.stringify(operation.payload),
          operation.status || "accepted",
          operation.result === undefined || operation.result === null
            ? null
            : JSON.stringify(operation.result),
        ]
      );
    },

    async saveConflict(tenantId, conflict) {
      const { query } = pool();
      await query(
        `INSERT INTO sync_conflicts
           (tenant_id, operation_id, terminal_id, order_id, code, message, details)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE code = VALUES(code), message = VALUES(message),
                                 details = VALUES(details), resolved = 0, resolved_at = NULL`,
        [
          tenantId,
          conflict.operation_id || `unknown:${Date.now()}`,
          conflict.terminal_id || "",
          conflict.order_id ?? null,
          conflict.code,
          String(conflict.message || "").slice(0, 500),
          conflict.details ? JSON.stringify(conflict.details) : null,
        ]
      );
    },

    async listConflicts(tenantId, filters = {}) {
      const { query } = pool();
      const limit = Math.min(Math.max(Number(filters.limit) || 50, 1), 200);
      const rows = await query(
        `SELECT id, operation_id, terminal_id, order_id, code, message, details, resolved, created_at
           FROM sync_conflicts
          WHERE tenant_id = ? AND resolved = 0
          ORDER BY id DESC
          LIMIT ?`,
        [tenantId, limit]
      );
      return rows.map((row) => ({ ...row, details: cursors.parseJson(row.details) }));
    },

    /* ---------------- the owner terminal of an order ---------------- */

    async getOrderLock(tenantId, orderId) {
      const { queryOne } = pool();
      return queryOne(
        `SELECT * FROM sync_order_locks WHERE tenant_id = ? AND order_id = ? LIMIT 1`,
        [tenantId, orderId]
      );
    },

    async setOrderLock(tenantId, lock) {
      const { query } = pool();
      await query(
        `INSERT INTO sync_order_locks
           (tenant_id, order_id, terminal_id, version, heartbeat_at, acquired_at)
         VALUES (?, ?, ?, ?, ?, NOW())
         ON DUPLICATE KEY UPDATE terminal_id = VALUES(terminal_id),
                                 version = VALUES(version),
                                 heartbeat_at = VALUES(heartbeat_at)`,
        [
          tenantId,
          lock.order_id,
          lock.terminal_id,
          Number(lock.version || 1),
          lock.heartbeat_at ?? null,
        ]
      );
      await query(
        `UPDATE orders
            SET owner_terminal_id = ?, sync_locked_at = ?
          WHERE id = ? AND tenant_id = ?`,
        [lock.terminal_id, lock.heartbeat_at ?? null, lock.order_id, tenantId]
      );
    },

    async deleteOrderLock(tenantId, orderId) {
      const { query } = pool();
      await query(`DELETE FROM sync_order_locks WHERE tenant_id = ? AND order_id = ?`, [
        tenantId,
        orderId,
      ]);
      await query(
        `UPDATE orders SET owner_terminal_id = NULL WHERE id = ? AND tenant_id = ?`,
        [orderId, tenantId]
      );
    },

    async bumpOrderVersion(tenantId, orderId, delta = 1) {
      const { query } = pool();
      await query(
        `UPDATE orders SET sync_version = COALESCE(sync_version, 0) + ? WHERE id = ? AND tenant_id = ?`,
        [Number(delta) || 1, orderId, tenantId]
      );
    },

    /* ---------------- the order state ---------------- */

    async getOrderState(tenantId, orderId) {
      const { queryOne } = pool();
      const order = await queryOne(
        `SELECT id, status, payment_status, sync_version, owner_terminal_id, invoice_id
           FROM orders WHERE id = ? AND tenant_id = ? LIMIT 1`,
        [orderId, tenantId]
      );
      if (!order) return null;

      let invoice = null;
      if (order.invoice_id) {
        invoice = await queryOne(
          `SELECT id, total, paid_amount, status FROM invoices WHERE id = ? AND tenant_id = ? LIMIT 1`,
          [order.invoice_id, tenantId]
        );
      }

      const captured = await queryOne(
        `SELECT COUNT(*) AS payment_count, COALESCE(SUM(amount), 0) AS captured
           FROM payments
          WHERE tenant_id = ? AND order_id = ? AND status IN ('captured','settled','authorized')`,
        [tenantId, orderId]
      );

      const capturedMinor = Math.round(Number(captured?.captured || 0) * 100);
      const invoiceTotalMinor = invoice ? Math.round(Number(invoice.total || 0) * 100) : 0;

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
        has_captured_payments: Number(captured?.payment_count || 0) > 0,
        invoice_settled:
          !!invoice && (invoice.status === "paid" || capturedMinor >= invoiceTotalMinor),
      };
    },

    async getPaymentMethodTypes(tenantId, methodIds) {
      const { query } = pool();
      const ids = [...new Set((methodIds || []).map(Number).filter((v) => Number.isInteger(v) && v > 0))];
      if (!ids.length) return {};
      const rows = await query(
        `SELECT id, method_type FROM payment_methods WHERE tenant_id = ? AND id IN (${idPlaceholders(ids)})`,
        [tenantId, ...ids]
      );
      const out = {};
      for (const row of rows) out[String(row.id)] = row.method_type;
      return out;
    },

    /* ---------------- the domain operations ---------------- */

    async createOrder(tenantId, checkout) {
      // A terminal may never assert manager privileges or skip the closing
      // cycle. These are server-issued capabilities, never payload fields.
      return pos().createPosCheckoutDB(tenantId, {
        ...checkout,
        is_manager: false,
        bypass_close: false,
      });
    },

    async capturePayment(tenantId, payload) {
      return payments().createPaymentDB(tenantId, payload);
    },

    async setOrderStatus(tenantId, payload) {
      const { query, queryOne } = pool();
      const status = String(payload.status || "").trim();
      if (!ORDER_STATUSES.includes(status)) {
        throw AppError.badRequest(
          "INVALID_ORDER_STATUS",
          `status must be one of ${ORDER_STATUSES.join(", ")}`
        );
      }
      await query(
        `UPDATE orders SET status = ? WHERE id = ? AND tenant_id = ?`,
        [status, payload.order_id, tenantId]
      );
      return queryOne(`SELECT * FROM orders WHERE id = ? AND tenant_id = ? LIMIT 1`, [
        payload.order_id,
        tenantId,
      ]);
    },

    async voidOrder(tenantId, payload) {
      return voids().voidOrderDB(tenantId, payload.order_id, {
        reason_id: payload.reason_id,
        username: payload.username,
        is_manager: false,
        note: payload.note ?? null,
      });
    },

    async voidOrderItem(tenantId, payload) {
      return voids().voidOrderItemDB(tenantId, payload.order_item_id, {
        reason_id: payload.reason_id,
        username: payload.username,
        is_manager: false,
      });
    },

    /* ---------------- the reserved number ranges ---------------- */

    async getNumberReservation(tenantId, reservationId) {
      const { queryOne } = pool();
      return queryOne(
        `SELECT * FROM sync_number_reservations WHERE tenant_id = ? AND reservation_id = ? LIMIT 1`,
        [tenantId, reservationId]
      );
    },

    async saveNumberReservation(tenantId, reservation) {
      const { query } = pool();
      await query(
        `INSERT INTO sync_number_reservations
           (tenant_id, reservation_id, terminal_id, series, scope_id, start_no, end_no, status)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE status = VALUES(status)`,
        [
          tenantId,
          reservation.reservation_id,
          reservation.terminal_id,
          reservation.series,
          reservation.scope_id || "",
          reservation.start_no,
          reservation.end_no,
          reservation.status || "active",
        ]
      );
    },

    async nextNumberRange(tenantId, { series, scope_id: scopeId, count }) {
      const { query, withTransaction } = pool();
      const scope = scopeId || "";

      return withTransaction(async (conn) => {
        const [rows] = await conn.query(
          `SELECT next_value FROM sync_number_counters
            WHERE tenant_id = ? AND series = ? AND scope_id = ? FOR UPDATE`,
          [tenantId, series, scope]
        );

        const start = (Number(rows[0]?.next_value) || 0) + 1;
        const end = start + Number(count) - 1;

        if (rows.length) {
          await conn.query(
            `UPDATE sync_number_counters SET next_value = ? WHERE tenant_id = ? AND series = ? AND scope_id = ?`,
            [end, tenantId, series, scope]
          );
        } else {
          await conn.query(
            `INSERT INTO sync_number_counters (tenant_id, series, scope_id, next_value)
             VALUES (?, ?, ?, ?)`,
            [tenantId, series, scope, end]
          );
        }

        return { start, end };
      });
    },

    /* ---------------- the master data ---------------- */

    async getSnapshotRows(tenantId, table, { after_id: afterId, limit }) {
      const { query } = pool();
      const statement = SNAPSHOT_STATEMENTS[table];
      if (!statement) return [];

      const after = Number(afterId) || 0;
      const rows = await query(statement, [tenantId, after, limit]);
      return rows;
    },
  };
}


module.exports = { createMysqlAdapter };
