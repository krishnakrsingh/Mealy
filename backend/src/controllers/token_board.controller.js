/**
 * Token board controller (public "now serving" board).
 */

const tokenBoardService = require("../services/token_board.service");
const { AppError } = require("../utils/errors");

const fail = (error) => {
  if (error && error.status) throw error;
  console.error(error);
  throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
};

/**
 * GET /api/v1/token-board/:outletId?token=<display token>
 *
 * The display token is the access key of the public board; staff screens may
 * call the endpoint with a session instead (the route layer enforces it).
 */
exports.board = async (req, res) => {
  try {
    const board = await tokenBoardService.getTokenBoard({
      outletId: req.params.outletId ? Number(req.params.outletId) : undefined,
      token: req.query.token || req.get("x-board-token") || null,
    });
    // Screens auto-refresh; keep proxies from caching the board.
    res.set("Cache-Control", "no-store");
    return res.status(200).json({ success: true, board });
  } catch (error) {
    return fail(error);
  }
};

/** GET /api/v1/token-board/:outletId/verify?token=... — light access probe */
exports.verify = async (req, res) => {
  try {
    const outlet = await tokenBoardService.requireOutletForBoard({
      outletId: req.params.outletId ? Number(req.params.outletId) : undefined,
      token: req.query.token || req.get("x-board-token") || null,
    });
    return res.status(200).json({
      success: true,
      outlet: { id: Number(outlet.id), name: outlet.name },
    });
  } catch (error) {
    return fail(error);
  }
};
