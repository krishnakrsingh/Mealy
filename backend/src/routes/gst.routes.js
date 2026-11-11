const { Router } = require("express");

const {
  isLoggedIn,
  isAuthenticated,
  authorize,
  isSubscriptionActive,
} = require("../middlewares/auth.middleware");
const { PERMISSIONS } = require("../config/permissions.config");
const { validate, body, param, query, requiredString } = require("../utils/validation");
const controller = require("../controllers/gst.controller");

const router = Router();

const auth = [isLoggedIn, isAuthenticated, isSubscriptionActive, authorize([PERMISSIONS.SETTINGS_VIEW])];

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

/* --- FEA-07: IRN / e-way bill / GSTR-3B ------------------------------------
 * Inline handlers (controller file untouched): services are called directly.
 * ------------------------------------------------------------------------ */

const gstService = require("../services/gst.service");
const {
  generateEwayBillDocument,
  validateEwayBillDoc,
  createEwayAdapter,
  saveEwayBillDB,
  listEwayBillsDB,
} = require("../services/eway.service");

const newHandlers = {
  async regenerateIrn(req, res, next) {
    try {
      const data = await gstService.regenerateInvoiceIrnDB(req.user.tenant_id, Number(req.params.id));
      return res.status(200).json({ success: true, data });
    } catch (error) {
      return next(error);
    }
  },
  async buildGstr3b(req, res, next) {
    try {
      const data = await gstService.buildGstr3bExportDB(req.user.tenant_id, {
        from: req.query.from || null,
        to: req.query.to || null,
      });
      return res.status(200).json({ success: true, data });
    } catch (error) {
      return next(error);
    }
  },
  async generateEwayBill(req, res, next) {
    try {
      const doc = generateEwayBillDocument(req.body || {});
      const validation = validateEwayBillDoc(doc);
      const adapter = createEwayAdapter({ provider: (req.body || {}).provider || "mock" });
      const result = await adapter.createEwayBill(doc);
      const saved = await saveEwayBillDB(req.user.tenant_id, {
        invoice_id: (req.body || {}).invoice_id || null,
        document: result.document,
      });
      return res.status(201).json({ success: true, data: { ...result, validation, saved } });
    } catch (error) {
      return next(error);
    }
  },
  async validateEwayBill(req, res, next) {
    try {
      const data = validateEwayBillDoc(req.body || {});
      return res.status(200).json({ success: true, data });
    } catch (error) {
      return next(error);
    }
  },
  async listEwayBills(req, res, next) {
    try {
      const data = await listEwayBillsDB(req.user.tenant_id);
      return res.status(200).json({ success: true, data });
    } catch (error) {
      return next(error);
    }
  },
};

router.post(
  "/invoices/:id/irn",
  ...auth,
  validate([param("id").isInt({ min: 1 })]),
  newHandlers.regenerateIrn
);

router.get(
  "/gstr3b",
  ...auth,
  validate([
    query("from").optional({ values: "falsy" }).isISO8601(),
    query("to").optional({ values: "falsy" }).isISO8601(),
  ]),
  newHandlers.buildGstr3b
);

router.post(
  "/eway-bills",
  ...auth,
  newHandlers.generateEwayBill
);

router.post(
  "/eway-bills/validate",
  ...auth,
  newHandlers.validateEwayBill
);

router.get(
  "/eway-bills",
  ...auth,
  newHandlers.listEwayBills
);

module.exports = router;
