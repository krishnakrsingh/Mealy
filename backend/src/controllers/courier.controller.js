/**
 * Courier controller.
 */

const courierService = require("../services/courier.service");
const { AppError } = require("../utils/errors");

/**
 * GET /api/v1/delivery/couriers
 */
exports.listCouriers = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const couriers = await courierService.listCouriers(tenantId, {
      includeInactive: req.query.includeInactive === "true",
      onlyAvailable: req.query.onlyAvailable === "true",
    });
    return res.status(200).json({ success: true, data: couriers });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * GET /api/v1/delivery/couriers/:id
 */
exports.getCourier = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const courier = await courierService.getCourier(tenantId, Number(req.params.id));
    return res.status(200).json({ success: true, data: courier });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * POST /api/v1/delivery/couriers
 */
exports.createCourier = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const courier = await courierService.createCourier(tenantId, req.body);
    return res.status(201).json({ success: true, data: courier });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * PUT /api/v1/delivery/couriers/:id
 */
exports.updateCourier = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const courier = await courierService.updateCourier(
      tenantId,
      Number(req.params.id),
      req.body
    );
    return res.status(200).json({ success: true, data: courier });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * DELETE /api/v1/delivery/couriers/:id
 */
exports.deleteCourier = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const result = await courierService.deleteCourier(tenantId, Number(req.params.id));
    return res.status(200).json({ success: true, data: result });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * PATCH /api/v1/delivery/couriers/:id/availability
 */
exports.setAvailability = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const courier = await courierService.setAvailability(
      tenantId,
      Number(req.params.id),
      req.body.is_available !== false
    );
    return res.status(200).json({ success: true, data: courier });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * GET /api/v1/delivery/couriers/jobs/available
 */
exports.listAvailableJobs = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const jobs = await courierService.listAvailableJobs(
      tenantId,
      req.query.courierId ? Number(req.query.courierId) : null
    );
    return res.status(200).json({ success: true, data: jobs });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * GET /api/v1/delivery/couriers/:id/deliveries
 */
exports.listCourierDeliveries = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const deliveries = await courierService.listCourierDeliveries(
      tenantId,
      Number(req.params.id)
    );
    return res.status(200).json({ success: true, data: deliveries });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};
