const { Router } = require("express");

const {
  isLoggedIn,
  isAuthenticated,
  authorize,
  isSubscriptionActive,
} = require("../middlewares/auth.middleware");
const { SCOPES } = require("../config/user.config");
const { validate, body, param, query, requiredString } = require("../utils/validation");
const controller = require("../controllers/gst.controller");

const router = Router();

const auth = [isLoggedIn, isAuthenticated, isSubscriptionActive, authorize([SCOPES.SETTINGS])];

/* --- tax templates ---------------------------------------------------- */

router.get(
  "/tax-templates",
  ...auth,
  controller.getTaxTemplates
);

router.post(
  "/tax-templates",
  ...auth,
  validate([
    requiredString("name", { max: 150 }),
    body("lines").optional().isArray(),
  ]),
  controller.saveTaxTemplate
);

router.get(
  "/tax-templates/:id",
  ...auth,
  validate([param("id").isInt({ min: 1 })]),
  controller.getTaxTemplate
);

router.patch(
  "/tax-templates/:id",
  ...auth,
  validate([param("id").isInt({ min: 1 }), requiredString("name", { max: 150 })]),
  controller.saveTaxTemplate
);

router.delete(
  "/tax-templates/:id",
  ...auth,
  validate([param("id").isInt({ min: 1 })]),
  controller.deleteTaxTemplate
);

/* --- HSN / SAC -------------------------------------------------------- */

router.get(
  "/hsn-codes",
  ...auth,
  controller.getHsnCodes
);

router.post(
  "/hsn-codes",
  ...auth,
  validate([
    requiredString("hsn_code", { max: 12 }),
    body("gst_rate").optional().isFloat({ min: 0 }),
  ]),
  controller.saveHsnCode
);

router.patch(
  "/hsn-codes/:id",
  ...auth,
  validate([param("id").isInt({ min: 1 }), requiredString("hsn_code", { max: 12 })]),
  controller.saveHsnCode
);

router.delete(
  "/hsn-codes/:id",
  ...auth,
  validate([param("id").isInt({ min: 1 })]),
  controller.deleteHsnCode
);

/* --- fiscal years ----------------------------------------------------- */

router.get(
  "/fiscal-years",
  ...auth,
  controller.getFiscalYears
);

router.post(
  "/fiscal-years",
  ...auth,
  validate([
    requiredString("name", { max: 64 }),
    body("start_date").isISO8601(),
    body("end_date").isISO8601(),
  ]),
  controller.saveFiscalYear
);

router.patch(
  "/fiscal-years/:id",
  ...auth,
  validate([
    param("id").isInt({ min: 1 }),
    requiredString("name", { max: 64 }),
    body("start_date").isISO8601(),
    body("end_date").isISO8601(),
  ]),
  controller.saveFiscalYear
);

router.get(
  "/fiscal-years/current",
  ...auth,
  controller.getCurrentFiscalYear
);

/* --- bill series ------------------------------------------------------ */

router.get(
  "/bill-series",
  ...auth,
  validate([query("outlet_id").optional({ values: "falsy" }).isInt({ min: 1 })]),
  controller.getBillSeries
);

router.post(
  "/bill-series",
  ...auth,
  validate([
    requiredString("series_code", { max: 12 }),
    requiredString("financial_year", { max: 20 }),
    body("outlet_id").optional({ values: "falsy" }).isInt({ min: 1 }),
    body("next_number").optional().isInt({ min: 1 }),
  ]),
  controller.saveBillSeries
);

router.patch(
  "/bill-series/:id",
  ...auth,
  validate([param("id").isInt({ min: 1 }), requiredString("series_code", { max: 12 })]),
  controller.saveBillSeries
);

router.post(
  "/bill-series/next-number",
  ...auth,
  validate([
    requiredString("series_code", { max: 12 }),
    body("outlet_id").optional({ values: "falsy" }).isInt({ min: 1 }),
    body("financial_year").optional({ values: "falsy" }).isString(),
  ]),
  controller.nextBillNumber
);

router.get(
  "/bill-series/format",
  ...auth,
  controller.formatBillNumber
);

/* --- GSTR-1 ----------------------------------------------------------- */

router.get(
  "/gstr1",
  ...auth,
  validate([
    query("from").optional({ values: "falsy" }).isISO8601(),
    query("to").optional({ values: "falsy" }).isISO8601(),
    query("format").optional({ values: "falsy" }).isIn(["json", "csv"]),
    query("outlet_id").optional({ values: "falsy" }).isInt({ min: 1 }),
  ]),
  controller.buildGstr1
);

router.post(
  "/gstr1/rows",
  ...auth,
  controller.buildGstr1Rows
);

router.post(
  "/gstr1/csv",
  ...auth,
  controller.gstr1Csv
);

router.get(
  "/gstr1/exports",
  ...auth,
  controller.listGstExports
);

router.post(
  "/gstr1/exports",
  ...auth,
  validate([
    requiredString("financial_year", { max: 20 }),
    body("month").isInt({ min: 1, max: 12 }),
  ]),
  controller.saveGstExport
);

/* --- pure calculator -------------------------------------------------- */

router.post(
  "/compute",
  ...auth,
  validate([
    body("lines").isArray(),
    body("scheme")
      .optional()
      .isIn(["regular", "composition", "unregistered", "operator_supply"]),
    body("inclusive").optional().isBoolean(),
    body("inter_state").optional().isBoolean(),
  ]),
  controller.computeGst
);

module.exports = router;
