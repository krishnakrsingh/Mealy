const { AppError, asyncHandler } = require("../utils/errors");
const printerService = require("../services/printer.service");
const transport = require("../services/print_transport.service");
const audit = require("../services/audit.service");

/**
 * GET /api/v1/printers
 */
const listPrinters = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const data = await printerService.getPrinterConfigsDB(tenantId);
    return res.status(200).json({ success: true, data });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * GET /api/v1/printers/transports
 * Which transports can actually be used from this server.
 */
const listTransports = async (req, res) => {
  try {
    const data = await transport.describeTransports();
    return res.status(200).json({ success: true, data });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * GET /api/v1/printers/:id
 */
const getPrinter = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const data = await printerService.getPrinter(tenantId, req.params.id);
    return res.status(200).json({ success: true, data });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * POST /api/v1/printers
 */
const createPrinter = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const data = await printerService.createPrinter(tenantId, req.body);
    await audit.record(
      {
        action: audit.ACTIONS.CREATE,
        entity: "printer_config",
        entity_id: data.id,
        summary: `Printer created: ${data.name}`,
        after: data,
      },
      audit.contextFromRequest(req)
    );
    return res.status(201).json({ success: true, data });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * PUT /api/v1/printers/:id
 */
const updatePrinter = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const data = await printerService.updatePrinter(tenantId, req.params.id, req.body);
    await audit.record(
      {
        action: audit.ACTIONS.UPDATE,
        entity: "printer_config",
        entity_id: data.id,
        summary: `Printer updated: ${data.name}`,
        after: data,
      },
      audit.contextFromRequest(req)
    );
    return res.status(200).json({ success: true, data });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * DELETE /api/v1/printers/:id
 */
const deletePrinter = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const data = await printerService.deletePrinter(tenantId, req.params.id);
    await audit.record(
      {
        action: audit.ACTIONS.DELETE,
        entity: "printer_config",
        entity_id: req.params.id,
        summary: "Printer deleted",
      },
      audit.contextFromRequest(req)
    );
    return res.status(200).json({ success: true, data });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * POST /api/v1/printers/:id/default
 */
const setDefaultPrinter = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const data = await printerService.setDefaultPrinter(tenantId, req.params.id);
    return res.status(200).json({ success: true, data });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * GET /api/v1/printers/:id/status
 * Ask the printer whether it answers.
 */
const printerStatus = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const data = await printerService.checkPrinterStatus(tenantId, req.params.id);
    return res.status(200).json({ success: true, data });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * POST /api/v1/printers/:id/test
 * Print a test ticket.
 */
const testPrint = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const data = await printerService.testPrint(tenantId, req.params.id);
    return res.status(200).json({ success: true, data });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

module.exports = {
  listPrinters: asyncHandler(listPrinters),
  listTransports: asyncHandler(listTransports),
  getPrinter: asyncHandler(getPrinter),
  createPrinter: asyncHandler(createPrinter),
  updatePrinter: asyncHandler(updatePrinter),
  deletePrinter: asyncHandler(deletePrinter),
  setDefaultPrinter: asyncHandler(setDefaultPrinter),
  printerStatus: asyncHandler(printerStatus),
  testPrint: asyncHandler(testPrint),
};
