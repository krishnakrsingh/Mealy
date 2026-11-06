const {
  getCategoriesDB,
  getPaymentTypesDB,
  getPrintSettingDB,
  getStoreSettingDB,
  getStoreTablesDB,
  getServiceChargeDB,
} = require("../services/settings.service");
const {
  getAllMenuItemsDB,
  getAllAddonsDB,
  getAllVariantsDB,
} = require("../services/menu_item.service");
const { createOrderDB, getPOSQROrdersCountDB, getPOSQROrdersDB, updateQROrderStatusDB, cancelAllQROrdersDB, createPosCheckoutDB } = require("../services/pos.service");
const { getPrinterConfigsDB, addPrinterConfigDB, updatePrinterConfigDB, deletePrinterConfigDB } = require("../services/printer.service");
const { voidOrderDB, voidOrderItemDB } = require("../services/void.service");
const { AppError } = require("../utils/errors");

exports.getPOSInitData = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;

    const [categories, paymentTypes, printSettings, storeSettings, storeTables, serviceCharge, printerConfigs] = await Promise.all([
      getCategoriesDB(tenantId),
      getPaymentTypesDB(true, tenantId),
      getPrintSettingDB(tenantId),
      getStoreSettingDB(tenantId),
      getStoreTablesDB(tenantId),
      getServiceChargeDB(tenantId),
      getPrinterConfigsDB(tenantId)
    ]);

    const [menuItems, addons, variants] = await Promise.all([
      getAllMenuItemsDB(tenantId),
      getAllAddonsDB(tenantId),
      getAllVariantsDB(tenantId)
    ]);

    const formattedMenuItems = menuItems.map((item) => {
      const itemAddons = addons.filter((addon) => addon.item_id == item.id);
      const itemVariants = variants.filter(
        (variant) => variant.item_id == item.id
      );

      /* Recipes, cost prices and stock levels are terminal-internal: the
         till displays prices but never receives recipes or stock. The server
         re-prices every checkout, so a stale client price can never become a
         cheaper bill. */
      const { recipeItems, net_price, ...itemTill } = item;

      return {
        ...itemTill,
        addons: [...itemAddons],
        variants: [...itemVariants],
      };
    });

    return res.status(200).json({
      categories,
      paymentTypes,
      printSettings,
      storeSettings,
      storeTables,
      menuItems: formattedMenuItems,
      serviceCharge,
      printerConfigs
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

exports.createOrder = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const username = req.user.username;
    const {cart, deliveryType, customerType, customerId, tableId, selectedQrOrderItem} = req.body;

    if(cart?.length == 0) {
      return res.status(400).json({
        success: false,
        message: req.__("cart_is_empty") // Translate message
      });
    }

    const result = await createOrderDB(tenantId, cart, deliveryType, customerType, customerId?.phone || null, tableId || null, 'pending', null, username);

    if(selectedQrOrderItem) {
      await updateQROrderStatusDB(tenantId, selectedQrOrderItem, "completed");
    }

    return res.status(200).json({
      success: true,
      message: req.__("order_created_token", { token: result.tokenNo }), // Translate message
      tokenNo: result.tokenNo,
      orderId: result.orderId,
      totals: result.totals,
    });

  } catch (error) {
    if (error && error.status) throw error;
    console.error(error);
    return res.status(500).json({
      success: false,
      message: req.__("error_processing_request_try_later") // Translate message
    });
  }
};


/**
 * DEPRECATED — thin wrapper over the authoritative checkout.
 *
 * This used to create the invoice and the order directly from the totals the
 * browser sent, which let a cashier under-bill by editing a request. The
 * register now calls `/pos/checkout`; this endpoint is kept only so that an
 * unpatched terminal keeps working, and it ignores every money field in the
 * payload. All amounts are priced on the server.
 */
exports.createOrderAndInvoice = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const username = req.user.username;
    const {
      cart,
      deliveryType,
      customerType,
      customerId,
      tableId,
      selectedQrOrderItem,
      selectedPaymentType,
    } = req.body;

    if (!Array.isArray(cart) || cart.length === 0) {
      return res.status(400).json({
        success: false,
        message: req.__("cart_is_empty"), // Translate message
      });
    }

    if (!selectedPaymentType) {
      return res.status(400).json({
        success: false,
        message: req.__("orders.select_payment_method"),
      });
    }

    /* The legacy customer field could be the phone number itself or an object
       carrying it. */
    const customerPhone =
      typeof customerId === "object" && customerId !== null
        ? customerId.phone || null
        : customerId || null;

    const orderType =
      deliveryType === "takeaway" ? "takeaway"
        : deliveryType === "delivery" ? "delivery" : "dine_in";

    /* The service charge comes from the tenant configuration inside the
       checkout; the totals that used to arrive from the browser are gone. */

    const result = await createPosCheckoutDB(tenantId, {
      cart,
      delivery_type: deliveryType || null,
      customer_type: customerType || "WALKIN",
      customer_id: customerPhone,
      table_id: tableId || null,
      order_type: orderType,
      is_manager: req.user.role === "admin",
      payments: [{ payment_method_id: Number(selectedPaymentType) }],
      client_request_id: req.get("Idempotency-Key") || null,
      username,
    });

    if (selectedQrOrderItem) {
      await updateQROrderStatusDB(tenantId, selectedQrOrderItem, "completed");
    }

    return res.status(200).json({
      success: true,
      message: req.__("order_created_token", { token: result.tokenNo }), // Translate message
      tokenNo: result.tokenNo,
      orderId: result.orderId,
      invoiceId: result.invoiceId,
      totals: result.totals,
    });
  } catch (error) {
    if (error && error.status) throw error;
    console.error(error);
    return res.status(500).json({
      success: false,
      message: req.__("error_processing_request_try_later") // Translate message
    });
  }
};

exports.getPOSQROrdersCount = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;

    const totalQROrders = await getPOSQROrdersCountDB(tenantId);
    return res.status(200).json({
      status: true,
      totalQROrders: totalQROrders
    })
  } catch (error) {
    if (error && error.status) throw error;
    console.error(error);
    return res.status(500).json({
      success: false,
      message: req.__("something_went_wrong_try_later"), // Translate message
    });
  }
};

exports.getPOSQROrders = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;

    const { kitchenOrders, kitchenOrdersItems, addons } = await getPOSQROrdersDB(tenantId);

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

    return res.status(200).json(formattedOrders)
  } catch (error) {
    if (error && error.status) throw error;
    console.error(error);
    return res.status(500).json({
      success: false,
      message: req.__("something_went_wrong_try_later"), // Translate message
    });
  }
};

exports.updatePOSQROrderStatus = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const orderId = req.params.id;
    const status = req.body.status;

    if(!status) {
      return res.status(400).json({
        success: false,
        message: req.__("please_provide_required_details") // Translate message
      });
    }

    await updateQROrderStatusDB(tenantId, orderId, status);
    return res.status(200).json({
      status: true,
      message: req.__("qr_order_item_status_updated") // Translate message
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

exports.cancelAllQROrders = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const status = 'cancelled';

    await cancelAllQROrdersDB(tenantId, status);
    return res.status(200).json({
      status: true,
      message: req.__("all_qr_order_items_cleared") // Translate message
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

// ─── Printer Config CRUD ──────────────────────────────────

exports.addPrinterConfig = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const { name, transport, address, paper_size, is_default, is_kot_printer, auto_cut } = req.body;

    if (!name || !transport || !address) {
      return res.status(400).json({ success: false, message: 'Name, transport, and address are required.' });
    }

    const id = await addPrinterConfigDB(tenantId, { name, transport, address, paper_size, is_default, is_kot_printer, auto_cut });

    // Return the full updated list so the client can sync
    const printerConfigs = await getPrinterConfigsDB(tenantId);

    return res.status(200).json({ success: true, id, printerConfigs });
  } catch (error) {
    if (error && error.status) throw error;
    console.error(error);
    return res.status(500).json({ success: false, message: req.__("something_went_wrong_try_later") });
  }
};

exports.updatePrinterConfig = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const printerId = req.params.id;
    const updates = req.body;

    await updatePrinterConfigDB(tenantId, printerId, updates);

    const printerConfigs = await getPrinterConfigsDB(tenantId);
    return res.status(200).json({ success: true, printerConfigs });
  } catch (error) {
    if (error && error.status) throw error;
    console.error(error);
    return res.status(500).json({ success: false, message: req.__("something_went_wrong_try_later") });
  }
};

exports.deletePrinterConfig = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const printerId = req.params.id;

    await deletePrinterConfigDB(tenantId, printerId);

    const printerConfigs = await getPrinterConfigsDB(tenantId);
    return res.status(200).json({ success: true, printerConfigs });
  } catch (error) {
    if (error && error.status) throw error;
    console.error(error);
    return res.status(500).json({ success: false, message: req.__("something_went_wrong_try_later") });
  }
};

/**
 * Authoritative POS checkout: the server prices the cart, applies the
 * discounts, computes the tax and records the payments.
 */
exports.createCheckout = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const username = req.user.username;

    const {
      cart = [],
      delivery_type = null,
      customer_type = "WALKIN",
      customer_id = null,
      table_id = null,
      order_type = "dine_in",
      outlet_id = null,
      discount_ids = [],
      coupon_code = null,
      reason_id = null,
      gst = {},
      payments = [],
      client_request_id = null,
      notes = null,
    } = req.body || {};

    const result = await createPosCheckoutDB(tenantId, {
      cart,
      delivery_type,
      customer_type,
      customer_id,
      table_id,
      order_type,
      outlet_id: outlet_id ? Number(outlet_id) : null,
      discount_ids,
      coupon_code,
      reason_id: reason_id ? Number(reason_id) : null,
      is_manager: req.user.role === "admin",
      gst,
      payments,
      client_request_id:
        client_request_id || req.get("Idempotency-Key") || null,
      username,
      notes,
    });

    return res.status(result.idempotent ? 200 : 201).json({ success: true, data: result });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * Void a whole order (a reason is always required).
 */
exports.voidOrder = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const username = req.user.username;
    const { reason_id, note = null } = req.body || {};

    const result = await voidOrderDB(tenantId, Number(req.params.id), {
      reason_id: reason_id ? Number(reason_id) : null,
      username,
      is_manager: req.user.role === "admin",
      note,
    });

    return res.status(200).json({
      success: true,
      data: {
        order_id: result.order.id,
        reason: result.reason.reason,
        items_voided: result.items,
        stock_restored: result.movements.length,
      },
    });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * Void a single order item (a reason is always required).
 */
exports.voidOrderItem = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const username = req.user.username;
    const { reason_id, note = null } = req.body || {};

    const result = await voidOrderItemDB(tenantId, Number(req.params.id), {
      reason_id: reason_id ? Number(reason_id) : null,
      username,
      is_manager: req.user.role === "admin",
      note,
    });

    return res.status(200).json({
      success: true,
      data: {
        order_item_id: result.item.id,
        order_id: result.item.order_id,
        reason: result.reason.reason,
        stock_restored: result.movements.length,
      },
    });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};
