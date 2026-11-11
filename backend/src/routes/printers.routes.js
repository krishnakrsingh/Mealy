const { Router } = require("express");

const {
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize,
} = require("../middlewares/auth.middleware");
const { PERMISSIONS } = require("../config/permissions.config");
const { validate, body, idParam, requiredString, optionalString } = require("../utils/validation");
const {
  listPrinters,
  listTransports,
  getPrinter,
  createPrinter,
  updatePrinter,
  deletePrinter,
  setDefaultPrinter,
  printerStatus,
  testPrint,
} = require("../controllers/printer.controller");

const router = Router();

const auth = [isLoggedIn, isAuthenticated, isSubscriptionActive, authorize([PERMISSIONS.SETTINGS_VIEW, PERMISSIONS.KITCHEN_VIEW])];

router.get("/", ...auth, listPrinters);
router.get("/transports", ...auth, listTransports);
router.post(
  "/",
  ...auth,
  validate([
    requiredString("name", { max: 100 }),
    body("transport").isIn(["tcp", "usb", "bluetooth", "browser", "agent"]),
    body("printer_type").optional({ values: "falsy" }).isIn(["receipt", "kot", "label", "report"]),
    body("command_set").optional({ values: "falsy" }).isIn(["escpos", "star", "tspl", "zpl"]),
    body("encoding").optional({ values: "falsy" }).isIn(["cp437", "cp850", "utf8"]),
    body("cut_type").optional({ values: "falsy" }).isIn(["none", "partial", "full"]),
    body("paper_size").optional({ values: "falsy" }).isInt({ min: 58, max: 80 }),
    body("char_width").optional({ values: "falsy" }).isInt({ min: 16, max: 64 }),
    body("station_id").optional({ values: "falsy" }).isInt({ min: 1 }),
    body("is_default").optional({ values: "falsy" }).isBoolean(),
    body("is_active").optional({ values: "falsy" }).isBoolean(),
    body("auto_cut").optional({ values: "falsy" }).isBoolean(),
    optionalString("address", { max: 255 }),
    optionalString("profile", { max: 64 }),
    optionalString("notes", { max: 500 }),
  ]),
  createPrinter
);
router.get("/:id", ...auth, validate([idParam("id")]), getPrinter);
router.put(
  "/:id",
  ...auth,
  validate([
    idParam("id"),
    optionalString("name", { max: 100 }),
    body("transport").optional({ values: "falsy" }).isIn(["tcp", "usb", "bluetooth", "browser", "agent"]),
    body("printer_type").optional({ values: "falsy" }).isIn(["receipt", "kot", "label", "report"]),
    body("command_set").optional({ values: "falsy" }).isIn(["escpos", "star", "tspl", "zpl"]),
    body("encoding").optional({ values: "falsy" }).isIn(["cp437", "cp850", "utf8"]),
    body("cut_type").optional({ values: "falsy" }).isIn(["none", "partial", "full"]),
    body("paper_size").optional({ values: "falsy" }).isInt({ min: 58, max: 80 }),
    body("char_width").optional({ values: "falsy" }).isInt({ min: 16, max: 64 }),
    body("station_id").optional({ values: "falsy" }).isInt({ min: 1 }),
    body("is_default").optional({ values: "falsy" }).isBoolean(),
    body("is_active").optional({ values: "falsy" }).isBoolean(),
    body("auto_cut").optional({ values: "falsy" }).isBoolean(),
    optionalString("address", { max: 255 }),
    optionalString("profile", { max: 64 }),
    optionalString("notes", { max: 500 }),
  ]),
  updatePrinter
);
router.delete("/:id", ...auth, validate([idParam("id")]), deletePrinter);
router.post("/:id/default", ...auth, validate([idParam("id")]), setDefaultPrinter);
router.get("/:id/status", ...auth, validate([idParam("id")]), printerStatus);
router.post("/:id/test", ...auth, validate([idParam("id")]), testPrint);

module.exports = router;
