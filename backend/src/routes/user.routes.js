const { Router } = require("express");

const {
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize,
} = require("../middlewares/auth.middleware");
const { PERMISSIONS } = require("../config/permissions.config");
const { validate, body, param } = require("../utils/validation");
const { getAllUsers, addUser, deleteUser, updateUser, updateUserPassword, getAllScopes } = require("../controllers/user.controller");

const router = Router();

const auth = [isLoggedIn, isAuthenticated, isSubscriptionActive];

router.get("/", ...auth, authorize([PERMISSIONS.STAFF_VIEW]), getAllUsers);
router.get("/scopes", ...auth, authorize([PERMISSIONS.SETTINGS_VIEW]), getAllScopes);

router.post(
  "/add",
  ...auth,
  authorize([PERMISSIONS.STAFF_CREATE]),
  validate([
    body("username").isString().trim().isLength({ min: 3, max: 95 }),
    body("password").isString().isLength({ min: 8, max: 128 }),
    body("name").isString().trim().isLength({ min: 1, max: 95 }),
    body("designation").optional({ values: "falsy" }).isString().isLength({ max: 50 }),
    body("phone").optional({ values: "falsy" }).isString().isLength({ max: 20 }),
    body("email").optional({ values: "falsy" }).isEmail(),
    body("role_id").optional({ values: "falsy" }).isInt({ min: 1 }).withMessage("must be a positive integer"),
    body("userScopes").optional().isArray({ max: 50 }),
  ]),
  addUser
);

router.delete(
  "/delete/:id",
  ...auth,
  authorize([PERMISSIONS.STAFF_DELETE]),
  validate([param("id").isString().trim().isLength({ min: 1, max: 95 })]),
  deleteUser
);

router.post(
  "/update/:id",
  ...auth,
  authorize([PERMISSIONS.STAFF_UPDATE]),
  validate([
    param("id").isString().trim().isLength({ min: 1, max: 95 }),
    body("name").isString().trim().isLength({ min: 1, max: 95 }),
    body("designation").optional({ values: "falsy" }).isString().isLength({ max: 50 }),
    body("phone").optional({ values: "falsy" }).isString().isLength({ max: 20 }),
    body("email").optional({ values: "falsy" }).isEmail(),
    body("role_id").optional({ values: "falsy" }).isInt({ min: 1 }).withMessage("must be a positive integer"),
    body("userScopes").optional().isArray({ max: 50 }),
  ]),
  updateUser
);

router.post(
  "/update-password/:id",
  ...auth,
  authorize([PERMISSIONS.STAFF_UPDATE]),
  validate([
    param("id").isString().trim().isLength({ min: 1, max: 95 }),
    body("password").isString().isLength({ min: 8, max: 128 }),
  ]),
  updateUserPassword
);

module.exports = router;
