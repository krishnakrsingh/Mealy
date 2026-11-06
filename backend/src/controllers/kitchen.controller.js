const { getKitchenOrdersDB, updateOrderItemStatusDB, getKdsBoardDB, getKdsAnalyticsDB, getKdsTallyDB } = require("../services/kitchen.service");
const { AppError, asyncHandler } = require("../utils/errors");

/**
 * GET /api/v1/kitchen
 * LEGACY flat KDS payload - kept for backward compatibility.
 */
const getKitchenOrders = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const {addons,kitchenOrders,kitchenOrdersItems} = await getKitchenOrdersDB(tenantId);

    const formattedOrders = kitchenOrders.map((order)=>{
      const orderItems = kitchenOrdersItems.filter((oi)=>oi.order_id == order.id);

      orderItems.forEach((oi, index)=>{
        const addonsIds = oi?.addons ? JSON.parse(oi?.addons) : null;

        if(addonsIds) {
          const itemAddons = addonsIds.map((addonId)=>{
            const addon = addons.filter((a)=>a.id == addonId);
            return addon[0];
          });
          orderItems[index].addons = [...itemAddons];
        }
      });

      return {
        ...order,
        items: orderItems
      }
    })

    return res.status(200).json(formattedOrders);
  } catch (error) {
    if (error && error.status) throw error;
    console.error(error);
    return res.status(500).json({
      success: false,
      message: req.__("something_went_wrong_try_later"), // Translate message
    });
  }
};

/**
 * POST /api/v1/kitchen/:id
 * LEGACY order item status update.
 */
const updateKitchenOrderItemStatus = async (req, res) => {
  try {
    const orderItemId = req.params.id;
    const { status } = req.body

    if(!status) {
      return res.status(400).json({
        success: false,
        message: req.__("invalid_request") // Translate message
      });
    }

    await updateOrderItemStatusDB(orderItemId, status, req.user.tenant_id);

    return res.status(200).json({
      success: true,
      message: req.__("order_item_status_updated") // Translate message
    });
  } catch (error) {
    if (error && error.status) throw error;
    console.error(error);
    return res.status(500).json({
      success: false,
      message: req.__("something_went_wrong_try_later"), // Translate message
    });
  }
};

/**
 * GET /api/v1/kitchen/kds
 * The station aware KDS board.
 *
 * Query: station_id, include_closed, hide_empty_stations, limit.
 */
const getKdsBoard = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const filters = {
      stationId: req.query.station_id ? Number(req.query.station_id) : undefined,
      includeClosed: req.query.include_closed === "true",
      hideEmptyStations: req.query.hide_empty_stations === "true",
      limit: req.query.limit ? Number(req.query.limit) : undefined,
    };
    const data = await getKdsBoardDB(tenantId, filters);
    return res.status(200).json({ success: true, data });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * GET /api/v1/kitchen/kds/analytics
 * Average prep time per station.
 */
const getKdsAnalytics = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const filters = {
      stationId: req.query.station_id ? Number(req.query.station_id) : undefined,
      from: req.query.from,
      to: req.query.to,
    };
    const data = await getKdsAnalyticsDB(tenantId, filters);
    return res.status(200).json({ success: true, data });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * GET /api/v1/kitchen/kds/tally
 * "All dishes" tally.
 */
const getKdsTally = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const filters = {
      stationId: req.query.station_id ? Number(req.query.station_id) : undefined,
      from: req.query.from,
      to: req.query.to,
    };
    const data = await getKdsTallyDB(tenantId, filters);
    return res.status(200).json({ success: true, data });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

module.exports = {
  getKitchenOrders: asyncHandler(getKitchenOrders),
  updateKitchenOrderItemStatus: asyncHandler(updateKitchenOrderItemStatus),
  getKdsBoard: asyncHandler(getKdsBoard),
  getKdsAnalytics: asyncHandler(getKdsAnalytics),
  getKdsTally: asyncHandler(getKdsTally),
};
