/** Customer account pure helpers - extracted verbatim. */
const crypto = require("crypto");
const bcrypt = require("bcryptjs");
const { AppError } = require("../../utils/errors");
const { CONFIG } = require("../../config");

/* -------------------------------------------------------------------------- */
/* Constants                                                                    */
/* -------------------------------------------------------------------------- */

/** The statuses a customer account may hold. */
const ACCOUNT_STATUSES = ["pending_verification", "active", "suspended", "deleted"];

/** The purposes a one-time code may have. */
const TOKEN_PURPOSES = ["email_verification", "password_reset"];

/** bcrypt rounds used for the customer password (validated, min 12). */
const PASSWORD_BCRYPT_ROUNDS = CONFIG.BCRYPT_ROUNDS;

/** The shortest password a customer may choose. */
const PASSWORD_MIN_LENGTH = 8;

/** How many failed logins lock an identifier out. */
const MAX_LOGIN_ATTEMPTS = 5;

/** The window (minutes) the failed attempts are counted in. */
const LOCKOUT_WINDOW_MINUTES = 15;

/** How long a refresh token stays valid. */
const SESSION_TTL_DAYS = 30;

/** How long an access token stays valid. */
const ACCESS_TOKEN_TTL_MINUTES = 120;

/** How long an e-mail verification code stays valid. */
const EMAIL_VERIFICATION_TTL_MINUTES = 15;

/** How long a password reset code stays valid. */
const PASSWORD_RESET_TTL_MINUTES = 30;

/** The number of digits of a one-time code. */
const VERIFICATION_CODE_LENGTH = 6;

/* -------------------------------------------------------------------------- */
/* Pure helpers                                                                 */
/* -------------------------------------------------------------------------- */

/**
 * Normalise an e-mail address. Returns null for an empty value.
 * @param {string} value
 * @returns {string|null}
 */
function normalizeEmail(value) {
  if (value === null || value === undefined) return null;
  const email = String(value).trim().toLowerCase();
  return email ? email : null;
}

/**
 * Normalise a phone number: digits, an optional leading `+`, nothing else.
 * @param {string} value
 * @returns {string|null}
 */
function normalizePhone(value) {
  if (value === null || value === undefined) return null;
  const raw = String(value).trim();
  if (!raw) return null;
  const hasPlus = raw.startsWith("+");
  const digits = raw.replace(/\D/g, "");
  if (!digits) return null;
  return hasPlus ? `+${digits}` : digits;
}

/**
 * Is the e-mail address syntactically usable?
 * @param {string|null} email
 * @returns {boolean}
 */
function isValidEmail(email) {
  if (!email) return false;
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email);
}

/**
 * Is the phone number usable?
 * @param {string|null} phone
 * @returns {boolean}
 */
function isValidPhone(phone) {
  if (!phone) return false;
  return /^\+?[0-9]{6,20}$/.test(phone);
}

/**
 * Hash a password with bcrypt.
 * @param {string} plain
 * @returns {Promise<string>}
 */
async function hashPassword(plain) {
  return bcrypt.hash(String(plain), PASSWORD_BCRYPT_ROUNDS);
}

/**
 * Check a password against its bcrypt hash.
 * @param {string} plain
 * @param {string} hash
 * @returns {Promise<boolean>}
 */
async function verifyPassword(plain, hash) {
  if (!hash) return false;
  try {
    return await bcrypt.compare(String(plain), String(hash));
  } catch (error) {
    return false;
  }
}

/**
 * The secret used to digest one-time codes and refresh tokens.
 *
 * `CREDENTIAL_ENCRYPTION_KEY` is preferred (it is the key the platform already
 * treats as its server-side secret); `JWT_SECRET` is the fallback.
 *
 * @returns {string}
 */
function digestSecret() {
  const secret = process.env.CREDENTIAL_ENCRYPTION_KEY || CONFIG.JWT_SECRET || "";
  if (!secret) {
    throw AppError.internal(
      "CUSTOMER_ACCOUNT_SECRET_MISSING",
      "The server secret used to protect customer sessions is not configured"
    );
  }
  return secret;
}

/**
 * The HMAC-SHA256 digest of a one-time code / refresh token.
 *
 * The digest is what is stored, so a leaked database row cannot be replayed.
 *
 * @param {string} value
 * @returns {string} hex digest
 */
function hashSecretValue(value) {
  return crypto
    .createHmac("sha256", digestSecret())
    .update(String(value))
    .digest("hex");
}

/**
 * Compare two hex digests without leaking their contents through timing.
 * @param {string} a
 * @param {string} b
 * @returns {boolean}
 */
function safeEqual(a, b) {
  const left = Buffer.from(String(a || ""), "utf8");
  const right = Buffer.from(String(b || ""), "utf8");
  if (left.length !== right.length || left.length === 0) return false;
  return crypto.timingSafeEqual(left, right);
}

/**
 * A six digit one-time code.
 * @returns {string}
 */
function generateVerificationCode() {
  const max = 10 ** VERIFICATION_CODE_LENGTH;
  return String(crypto.randomInt(0, max)).padStart(VERIFICATION_CODE_LENGTH, "0");
}

/**
 * An opaque refresh token.
 * @returns {string}
 */
function createRefreshToken() {
  return crypto.randomBytes(48).toString("base64url");
}

/**
 * Decide whether an identifier is locked out.
 *
 * Pure: the caller supplies the attempts so the decision can be unit tested
 * without a database.
 *
 * @param {Array<{successful?:number, created_at?:string|Date}>} attempts
 * @param {{maxAttempts?:number, windowMinutes?:number, now?:Date}} [options]
 * @returns {{locked:boolean, failures:number, retryAfterMinutes:number}}
 */
function evaluateLockout(attempts = [], options = {}) {
  const maxAttempts = Number(options.maxAttempts ?? MAX_LOGIN_ATTEMPTS);
  const windowMinutes = Number(options.windowMinutes ?? LOCKOUT_WINDOW_MINUTES);
  const now = options.now ? new Date(options.now) : new Date();
  const windowStart = now.getTime() - windowMinutes * 60 * 1000;

  const failures = (Array.isArray(attempts) ? attempts : []).filter((attempt) => {
    if (Number(attempt.successful || 0) === 1) return false;
    const at = new Date(attempt.created_at || 0).getTime();
    if (Number.isNaN(at)) return false;
    return at >= windowStart && at <= now.getTime();
  }).length;

  if (failures < maxAttempts) {
    return { locked: false, failures, retryAfterMinutes: 0 };
  }

  const retryAfterMinutes = Math.max(1, Math.ceil(windowMinutes / 2));
  return { locked: true, failures, retryAfterMinutes };
}

/**
 * Strip everything a client may never see from an account row.
 * @param {object|null} row
 * @returns {object|null}
 */
function sanitizeAccount(row) {
  if (!row) return null;
  const { password_hash, guest_session_token, ...safe } = row;
  return {
    ...safe,
    id: Number(safe.id),
    tenant_id: Number(safe.tenant_id),
    status: String(safe.status || "pending_verification"),
    email_verified: Boolean(safe.email_verified_at),
  };
}

module.exports = { ACCOUNT_STATUSES, TOKEN_PURPOSES, PASSWORD_BCRYPT_ROUNDS, PASSWORD_MIN_LENGTH, MAX_LOGIN_ATTEMPTS, LOCKOUT_WINDOW_MINUTES, SESSION_TTL_DAYS, ACCESS_TOKEN_TTL_MINUTES, EMAIL_VERIFICATION_TTL_MINUTES, PASSWORD_RESET_TTL_MINUTES, VERIFICATION_CODE_LENGTH, normalizeEmail, normalizePhone, isValidEmail, isValidPhone, hashPassword, verifyPassword, digestSecret, hashSecretValue, safeEqual, generateVerificationCode, createRefreshToken, evaluateLockout, sanitizeAccount };
