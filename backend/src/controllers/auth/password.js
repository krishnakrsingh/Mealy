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
  findResetTargetDB,
} = require("../../services/auth.service");
const {
  deleteUserRefreshTokensDB,
  updateUserPasswordDB,
} = require("../../services/user.service");
const { query } = require("../../db/pool");
const { updateTokenVersion } = require("../../services/plans.service");
const { invalidatePermissionCache } = require("../../services/permission.service");
const bcrypt = require("bcryptjs");
const logger = require("../../utils/logger");
const audit = require("../../services/audit.service");

// Per-account cooldown on reset-token issuance. Complements the IP limiter:
// an account cannot be spammed with reset mails from many source IPs. Kept in
// memory (like express-rate-limit's default store) so no new dependency or
// schema change is required.
const RESET_COOLDOWN_MS = 60 * 1000;
const lastResetIssuedAt = new Map();

// Test seams: controllable clock/mailer and a way to clear cooldown state.
let passwordDeps = { now: Date.now, mailTransport };
function setPasswordDeps(overrides = {}) {
  passwordDeps = {
    now: overrides.now || Date.now,
    mailTransport: overrides.mailTransport || mailTransport,
  };
}
function _resetCooldown() {
  lastResetIssuedAt.clear();
}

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
      const cooldownKey = `${target.tenant_id}:${username}`;
      const lastIssued = lastResetIssuedAt.get(cooldownKey);
      if (lastIssued && passwordDeps.now() - lastIssued < RESET_COOLDOWN_MS) {
        // Still return the generic success response so this cannot be used
        // to enumerate which accounts exist, but skip token/email issuance.
        return res.status(200).json({
          success: true,
          message: req.__("email_with_instructions_to_reset_password"),
        });
      }

      const token = crypto.randomBytes(20).toString("hex");

      const encryptedToken = crypto
        .createHash("sha256")
        .update(token)
        .digest("hex");

      const tokenValidity = new Date(passwordDeps.now() + 20 * 60 * 1000); // valid till next 20 mins

      const resetPasswordURL = `${CONFIG.FRONTEND_DOMAIN}/reset-password?token=${token}`;

      await forgotPasswordDB(username, encryptedToken, tokenValidity, target.tenant_id);

      // Link issuance is security-significant: record who requested it, for
      // which tenant/username and from where. Audit writes never throw.
      await audit.record(
        {
          action: audit.ACTIONS.SECURITY,
          entity: "password_reset",
          entity_id: target.tenant_id,
          summary: "Password reset link issued",
          meta: { requested_username: username },
        },
        {
          tenant_id: target.tenant_id,
          username,
          ip: req.ip,
          request_id: req.requestId,
        }
      );

      // An SMTP outage must not turn this into a 500, must not leak account
      // existence, and must not defeat the cooldown: the failure is logged but
      // the cooldown is still recorded below and the generic 200 is returned.
      try {
        await passwordDeps.mailTransport({
          to: username,
          subject: "Reset Your Password",
          html: `Here is link to reset your profile password, open link to setup new password. the link is only valid till next 20 minutes, don't share this link with anyone.<br/><br/>${resetPasswordURL}`,
        });
      } catch (mailError) {
        logger.error("Password reset mail failed", {
          message: mailError?.message,
          tenant_id: target.tenant_id,
        });
      }

      // Bound the in-memory map: drop stale entries before adding a new one.
      if (lastResetIssuedAt.size > 1000) {
        const cutoff = passwordDeps.now() - RESET_COOLDOWN_MS;
        for (const [key, issuedAt] of lastResetIssuedAt) {
          if (issuedAt < cutoff) lastResetIssuedAt.delete(key);
        }
      }
      lastResetIssuedAt.set(cooldownKey, passwordDeps.now());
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

      // AUTH-16: consume the token atomically before using it. The validity
      // check above is a plain SELECT, so two concurrent requests carrying the
      // same link can both pass it. The conditional DELETE below is the
      // single-use guard: only one request can remove a still-live token, and
      // the loser must fail closed instead of setting another new password.
      const consumed = await query(
        `DELETE FROM reset_password_tokens
         WHERE reset_token = ? AND expires_at > ?`,
        [encryptedToken, new Date()]
      );
      if (Number(consumed?.affectedRows || 0) !== 1) {
        return res.status(400).json({
          success: false,
          message: req.__("invalid_request_or_link_expired"), // Translate message
        });
      }

      const encryptedPassword = await bcrypt.hash(
        password,
        CONFIG.PASSWORD_SALT
      );

      await deleteUserRefreshTokensDB(username, tenantId);
      await updateUserPasswordDB(username, encryptedPassword, tenantId);

      // AUTH-05: bump the tenant token version so every access token minted
      // before this reset fails verification immediately (isAuthenticated
      // compares the token's tokenVersion against tenants.token_version).
      // Refresh sessions are already revoked above; this closes the window for
      // a stolen access token that is still within its JWT lifetime.
      await updateTokenVersion(tenantId);
      invalidatePermissionCache(username, tenantId);

      // A completed reset revoked every session/token for this user: record it
      // with the tenant, the affected username and the originating request id.
      await audit.record(
        {
          action: audit.ACTIONS.SECURITY,
          entity: "password_reset",
          entity_id: tenantId,
          summary: "Password reset completed",
        },
        {
          tenant_id: tenantId,
          username,
          request_id: req.requestId,
        }
      );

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

// Test seams for the forgot-password cooldown and its dependencies.
exports.setPasswordDeps = setPasswordDeps;
exports._resetCooldown = _resetCooldown;
