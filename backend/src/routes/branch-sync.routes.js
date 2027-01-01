/**
 * Branch -> cloud master sync.
 *
 * A branch uploads the FOH master changes it made while it was offline; the
 * cloud keeps the per (branch, table) cursors and serves the paged backfill
 * to the other branches. Mounted under `/api/v1/branch-sync`.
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
const { push, pull, status } = require("../controllers/branch_sync.controller");
const { BRANCH_TABLES } = require("../services/branch_sync.service");

const router = Router();

/**
 * Upload the master-data changes of a branch.
 */
router.post(
  "/push",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize([PERMISSIONS.SETTINGS_OUTLETS, PERMISSIONS.SETTINGS_GENERAL]),
  validate([
    body("branch_id").isInt({ min: 1 }),
    body("changes").isArray({ min: 1, max: 500 }),
  ]),
  push
);

/**
 * A page of the master-data backfill of a branch.
 */
router.get(
  "/pull",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize([PERMISSIONS.SETTINGS_VIEW]),
  validate([
    query("branch_id").isInt({ min: 1 }),
    query("table").isIn([...BRANCH_TABLES]),
    query("cursor").optional({ values: "falsy" }).isInt({ min: 0 }),
    query("limit").optional({ values: "falsy" }).isInt({ min: 1, max: 500 }),
  ]),
  pull
);

/**
 * The cursor bookkeeping of a branch.
 */
router.get(
  "/cursor",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize([PERMISSIONS.SETTINGS_VIEW]),
  validate([query("branch_id").isInt({ min: 1 })]),
  status
);

module.exports = router;
