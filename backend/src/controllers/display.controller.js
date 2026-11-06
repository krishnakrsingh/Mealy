/**
 * The customer-facing display (CFD).
 *
 * The board is public: it is a screen at the counter, not a staff screen. It
 * carries no price, no customer name and no internal id — only the token
 * number, the state and the elapsed time.
 */

const { AppError } = require("../utils/errors");
const display = require("../services/display.service");

/**
 * The board of an outlet.
 */
exports.board = async (req, res) => {
  try {
    const payload = await display.getDisplayBoard(Number(req.params.outletId), {
      timezone: req.query.timezone || undefined,
      menuUrl: req.query.menu_url || undefined,
    });
    return res.status(200).json({ success: true, data: payload });
  } catch (error) {
    if (error.status) throw error;
    console.error("[display] the board could not be built:", error.message);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * The "now serving" board of an outlet.
 */
exports.nowServing = async (req, res) => {
  try {
    const outlet = await display.findOutlet(Number(req.params.outletId));
    if (!outlet) throw AppError.notFound("OUTLET_NOT_FOUND", "Outlet not found");

    const entries = await display.listNowServing(
      Number(outlet.tenant_id),
      Number(outlet.id),
      Number(req.query.limit) || 20
    );

    const payload = {
      now_serving: entries.map((entry) => ({
        token: entry.token_no === null || entry.token_no === undefined ? null : String(entry.token_no),
        state: entry.state,
        called_at: entry.called_at,
      })),
      generated_at: new Date().toISOString(),
    };

    return res.status(200).json({ success: true, data: payload });
  } catch (error) {
    if (error.status) throw error;
    console.error("[display] the now serving board could not be built:", error.message);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * Call a token on the "now serving" board.
 */
exports.call = async (req, res) => {
  try {
    const outlet = await display.findOutlet(Number(req.params.outletId));
    if (!outlet) throw AppError.notFound("OUTLET_NOT_FOUND", "Outlet not found");

    const result = await display.callToken(Number(outlet.tenant_id), Number(outlet.id), {
      token_no: req.body.token_no,
      order_id: req.body.order_id,
    });

    return res.status(201).json({ success: true, data: result });
  } catch (error) {
    if (error.status) throw error;
    console.error("[display] the token could not be called:", error.message);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};
