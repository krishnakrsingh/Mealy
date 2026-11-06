const { Router } = require("express");

const {
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize,
} = require("../middlewares/auth.middleware");
const { SCOPES } = require("../config/user.config");
const { validate, body, param } = require("../utils/validation");
const { getAllUsers, addUser, deleteUser, updateUser, updateUserPassword, getAllScopes } = require("../controllers/user.controller");

const router = Router();

/**
 * Staff management is a privileged area: it can create accounts, change the
 * scopes granted to a colleague and reset a password. Before this guard every
 * authenticated staff member — including a cashier holding only the POS scope
 * — could do all of that (gap B26).
 */
const auth = [isLoggedIn, isAuthenticated, isSubscriptionActive];
const staffAdmin = [...auth, authorize([SCOPES.SETTINGS])];

router.get("/", ...staffAdmin, getAllUsers);
router.get("/scopes", ...auth, getAllScopes);

router.post(
  "/add",
  ...staffAdmin,
  validate([
    body("username").isString().trim().isLength({ min: 3, max: 95 }),
    body("password").isString().isLength({ min: 8, max: 128 }),
    body("name").isString().trim().isLength({ min: 1, max: 95 }),
    body("designation").optional({ values: "falsy" }).isString().isLength({ max: 50 }),
    body("phone").optional({ values: "falsy" }).isString().isLength({ max: 20 }),
    body("email").optional({ values: "falsy" }).isEmail(),
    body("userScopes").isArray({ max: 50 }),
  ]),
  addUser
);

router.delete(
  "/delete/:id",
  ...staffAdmin,
  validate([param("id").isString().trim().isLength({ min: 1, max: 95 })]),
  deleteUser
);

router.post(
  "/update/:id",
  ...staffAdmin,
  validate([
    param("id").isString().trim().isLength({ min: 1, max: 95 }),
    body("name").isString().trim().isLength({ min: 1, max: 95 }),
    body("designation").optional({ values: "falsy" }).isString().isLength({ max: 50 }),
    body("phone").optional({ values: "falsy" }).isString().isLength({ max: 20 }),
    body("email").optional({ values: "falsy" }).isEmail(),
    body("userScopes").optional().isArray({ max: 50 }),
  ]),
  updateUser
);

router.post(
  "/update-password/:id",
  ...staffAdmin,
  validate([
    param("id").isString().trim().isLength({ min: 1, max: 95 }),
    body("password").isString().isLength({ min: 8, max: 128 }),
  ]),
  updateUserPassword
);

module.exports = router;
