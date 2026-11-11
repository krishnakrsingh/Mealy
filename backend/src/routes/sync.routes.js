/**
 * Terminal sync protocol.
 *
 * The five messages of the protocol are documented in
 * the sync protocol (see test/sync/sync-protocol.test.js). The routes are mounted under `/api/v1/sync`.
 */

const { Router } = require("express");

const {
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize,
} = require("../middlewares/auth.middleware");
const { PERMISSIONS } = require("../config/permissions.config");
const { validate, body, query } = require("../utils/validation");
const {
  handshake,
  snapshot,
  reserveNumbers,
  push,
  pull,
  status,
} = require("../controllers/sync.controller");
const { NUMBER_SERIES } = require("../services/sync.service");

const router = Router();

/** Every message of the protocol names the terminal that sends it. */
const terminalId = (source) =>
  source("terminal_id").isString().trim().isLength({ min: 8, max: 64 });

/**
 * Negotiate the protocol version and register the terminal.
 */
router.post(
  "/handshake",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize([PERMISSIONS.POS_ACCESS]),
  validate([
    terminalId(body),
    body("protocol_version").isInt({ min: 1, max: 100 }),
    body("schema_version").isInt({ min: 1, max: 100 }),
    body("label").optional().isString().trim().isLength({ max: 150 }),
    body("outlet_id").optional({ values: "falsy" }).isInt({ min: 1 }),
    body("last_cursor").optional({ values: "falsy" }).isInt({ min: 0 }),
  ]),
  handshake
);

/**
 * One page of the master data a terminal needs.
 */
router.post(
  "/snapshot",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize([PERMISSIONS.POS_ACCESS]),
  validate([
    terminalId(body),
    body("since").optional({ values: "falsy" }).isInt({ min: 0 }),
    body("limit").optional({ values: "falsy" }).isInt({ min: 1, max: 500 }),
    body("tables").optional().isArray(),
    body("resume_token").optional({ values: "falsy" }).isString().isLength({ max: 512 }),
  ]),
  snapshot
);

/**
 * Reserve a range of invoice / token numbers for a terminal so offline
 * numbering can never collide.
 */
router.post(
  "/reserve-numbers",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize([PERMISSIONS.POS_ACCESS]),
  validate([
    terminalId(body),
    body("reservation_id").isString().trim().isLength({ min: 8, max: 128 }),
    body("series").isIn([...NUMBER_SERIES]),
    body("count").isInt({ min: 1, max: 1000 }),
    body("scope_id").optional({ values: "falsy" }).isString().trim().isLength({ max: 64 }),
  ]),
  reserveNumbers
);

/**
 * Apply the outbox of a terminal.
 */
router.post(
  "/push",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize([PERMISSIONS.POS_ACCESS]),
  validate([
    terminalId(body),
    body("operations").isArray({ min: 1, max: 200 }),
  ]),
  push
);

/**
 * The changes a terminal has not seen yet.
 */
router.get(
  "/pull",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize([PERMISSIONS.POS_ACCESS]),
  validate([
    terminalId(query),
    query("cursor").optional({ values: "falsy" }).isInt({ min: 0 }),
    query("limit").optional({ values: "falsy" }).isInt({ min: 1, max: 500 }),
  ]),
  pull
);

/**
 * The sync status of a terminal (badge + conflict counter).
 */
router.get(
  "/status",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize([PERMISSIONS.POS_ACCESS]),
  validate([
    query("terminal_id").optional({ values: "falsy" }).isString().trim().isLength({ max: 64 }),
  ]),
  status
);

module.exports = router;
