"use strict";
/**
 * Password flows (forgot/reset).
 * Moved verbatim from ../auth.controller.js (Facade split).
 * No logic change.
 */
const { CONFIG } = require("../../config");
const { mailTransport } = require("../../config/mailTransport");
const crypto = require("crypto");
const {
  forgotPasswordDB,
  checkForgotPasswordTokenDB,
  deleteForgotPasswordTokenDB,
  findResetTargetDB,
} = require("../../services/auth.service");
const {
  deleteUserRefreshTokensDB,
  updateUserPasswordDB,
} = require("../../services/user.service");
const bcrypt = require("bcryptjs");
const logger = require("../../utils/logger");

exports.forgotPassword = async (req, res) => {
  try {
    const username = req.body.username;
    const tenantHint =
      req.body?.tenant ?? req.body?.tenant_id ?? req.body?.restaurant ?? req.query?.tenant ?? req.query?.tenant_id ?? null;

    if (!username) {
      return res.status(400).json({
        success: false,
        message: req.__("please_provide_email_address"), // Translate message
      });
    }

    // Tenant scoping: a username shared by several restaurants requires an
    // explicit tenant (TENANT_REQUIRED), otherwise the reset is bound to the
    // single tenant that owns the username.
    let target = null;
    try {
      target = await findResetTargetDB(username, tenantHint);
    } catch (targetError) {
      if (targetError && targetError.code === "TENANT_REQUIRED") {
        return res.status(400).json({
          success: false,
          code: "TENANT_REQUIRED",
          message: targetError.message,
        });
      }
      throw targetError;
    }

    if (target) {
      const token = crypto.randomBytes(20).toString("hex");

      const encryptedToken = crypto
        .createHash("sha256")
        .update(token)
        .digest("hex");

      const tokenValidity = new Date(Date.now() + 20 * 60 * 1000); // valid till next 20 mins

      const resetPasswordURL = `${CONFIG.FRONTEND_DOMAIN}/reset-password?token=${token}`;

      await forgotPasswordDB(username, encryptedToken, tokenValidity, target.tenant_id);

      await mailTransport({
        to: username,
        subject: "Reset Your Password",
        html: `Here is link to reset your profile password, open link to setup new password. the link is only valid till next 20 minutes, don't share this link with anyone.<br/><br/>${resetPasswordURL}`,
      });
    }

    return res.status(200).json({
      success: true,
      message: req.__("email_with_instructions_to_reset_password"), // Translate message
    });
  } catch (error) {
    if (error && error.status) throw error;
    logger.error("Forgot password request failed", { message: error?.message, stack: error?.stack });
    return res.status(500).json({
      success: false,
      message: req.__("error_processing_request_try_later"), // Translate message
    });
  }
};

exports.resetPassword = async (req, res) => {
  try {
    const token = req.params.token;
    const password = req.body.password;
    const tenantHint =
      req.body?.tenant ?? req.body?.tenant_id ?? req.body?.restaurant ?? req.query?.tenant ?? req.query?.tenant_id ?? null;

    if (!password) {
      return res.status(400).json({
        success: false,
        message: req.__("please_provide_required_details"), // Translate message
      });
    }

    const encryptedToken = crypto
      .createHash("sha256")
      .update(token)
      .digest("hex");

    let user = null;
    try {
      user = await checkForgotPasswordTokenDB(
        encryptedToken,
        new Date(Date.now()),
        tenantHint
      );
    } catch (lookupError) {
      if (lookupError && lookupError.code === "TENANT_REQUIRED") {
        return res.status(400).json({
          success: false,
          code: "TENANT_REQUIRED",
          message: lookupError.message,
        });
      }
      throw lookupError;
    }
    if (user) {
      const username = user.username;
      const tenantId = user.tenant_id;

      const encryptedPassword = await bcrypt.hash(
        password,
        CONFIG.PASSWORD_SALT
      );

      await deleteUserRefreshTokensDB(username, tenantId);
      await updateUserPasswordDB(username, encryptedPassword, tenantId);

      // Delete the reset token that was just used — not the new password hash.
      // Passing the bcrypt hash here left the reset link replayable until it
      // expired.
      await deleteForgotPasswordTokenDB(encryptedToken);

      return res.status(200).json({
        success: true,
        message: req.__("password_changed_successfully"), // Translate message
      });
    } else {
      return res.status(400).json({
        success: false,
        message: req.__("invalid_request_or_link_expired"), // Translate message
      });
    }
  } catch (error) {
    if (error && error.status) throw error;
    return res.status(500).json({
      success: false,
      message: req.__("error_processing_request_try_later"), // Translate message
    });
  }
};
