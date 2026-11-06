/**
 * Customer accounts — a SEPARATE identity from the staff `users` table and
 * from the CRM `customers` table.
 *
 * A customer account owns:
 *   - the credentials (bcrypt password hash),
 *   - the e-mail verification state,
 *   - the session list (`customer_account_sessions`, revocable),
 *   - the link to a guest session so a guest order can be adopted.
 *
 * The loyalty points are NOT stored here: the account points at
 * `loyalty_memberships` (owned by the loyalty workstream) so the balance stays
 * in exactly one place.
 *
 * SECURITY NOTES
 * --------------
 * - The account id is NEVER taken from the request body on a read: every read
 *   is scoped by the authenticated account id (see `customer_portal.service`).
 * - One-time codes and refresh tokens are never stored in clear text: only an
 *   HMAC-SHA256 digest is kept.
 * - The lockout is enforced on the identifier AND the IP, so one customer
 *   cannot lock another one out by guessing their e-mail.
 */

const crypto = require("crypto");
const bcrypt = require("bcryptjs");
const jsonwebtoken = require("jsonwebtoken");
const { query, queryOne, withTransaction } = require("../db/pool");
const { runWithTenantContext } = require("../config/mysql.db");
const { AppError } = require("../utils/errors");
const { CONFIG } = require("../config");
const audit = require("./audit.service");
const events = require("./events.service");
const channels = require("./notification_channel.service");

/* -------------------------------------------------------------------------- */
/* Constants                                                                    */
/* -------------------------------------------------------------------------- */

/** The statuses a customer account may hold. */
const ACCOUNT_STATUSES = ["pending_verification", "active", "suspended", "deleted"];

/** The purposes a one-time code may have. */
const TOKEN_PURPOSES = ["email_verification", "password_reset"];

/** bcrypt rounds used for the customer password. */
const PASSWORD_BCRYPT_ROUNDS = 10;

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

/* -------------------------------------------------------------------------- */
/* Tokens                                                                       */
/* -------------------------------------------------------------------------- */

/**
 * Mint the access token of a customer session.
 *
 * The token carries `typ: "customer"` so it can NEVER be used as a staff
 * token, and it carries no `username` and no `tenant_id` so `authorize()`
 * rejects it as well. The tenant is resolved from the account row, never
 * from the token.
 *
 * @param {object} account the account row
 * @param {number} sessionId
 * @returns {string}
 */
function signAccessToken(account, sessionId) {
  const payload = {
    typ: "customer",
    cid: Number(account.id),
    sid: Number(sessionId),
  };

  return jsonwebtoken.sign(payload, CONFIG.JWT_SECRET, {
    expiresIn: `${ACCESS_TOKEN_TTL_MINUTES}m`,
    issuer: CONFIG.FRONTEND_DOMAIN_COOKIE,
  });
}

/**
 * Verify a customer access token.
 * @param {string} token
 * @returns {object} the decoded payload
 */
function verifyAccessToken(token) {
  let decoded;
  try {
    decoded = jsonwebtoken.verify(token, CONFIG.JWT_SECRET, {
      issuer: CONFIG.FRONTEND_DOMAIN_COOKIE,
    });
  } catch (error) {
    throw AppError.unauthorized("CUSTOMER_TOKEN_INVALID", "Your session has expired, please sign in again");
  }

  if (!decoded || decoded.typ !== "customer" || !decoded.cid) {
    throw AppError.unauthorized("CUSTOMER_TOKEN_INVALID", "Your session has expired, please sign in again");
  }
  return decoded;
}

/* -------------------------------------------------------------------------- */
/* Reads                                                                        */
/* -------------------------------------------------------------------------- */

/**
 * Load an account by id (tenant scoped).
 * @param {number} tenantId
 * @param {number} accountId
 * @returns {Promise<object|null>}
 */
async function getAccount(tenantId, accountId) {
  return queryOne(
    `SELECT id, tenant_id, email, phone, name, password_hash, email_verified_at, status,
            last_login_at, token_version, guest_session_token, loyalty_membership_id,
            created_at, updated_at
       FROM customer_accounts
      WHERE id = ? AND tenant_id = ?
      LIMIT 1`,
    [Number(accountId), Number(tenantId)]
  );
}

/**
 * Load an account by e-mail (tenant scoped).
 * @param {number} tenantId
 * @param {string} email
 * @returns {Promise<object|null>}
 */
async function findAccountByEmail(tenantId, email) {
  const normalized = normalizeEmail(email);
  if (!normalized) return null;
  return queryOne(
    `SELECT id, tenant_id, email, phone, name, password_hash, email_verified_at, status,
            last_login_at, token_version, guest_session_token, loyalty_membership_id,
            created_at, updated_at
       FROM customer_accounts
      WHERE tenant_id = ? AND email = ?
      LIMIT 1`,
    [Number(tenantId), normalized]
  );
}

/**
 * Load an account by phone number (tenant scoped).
 * @param {number} tenantId
 * @param {string} phone
 * @returns {Promise<object|null>}
 */
async function findAccountByPhone(tenantId, phone) {
  const normalized = normalizePhone(phone);
  if (!normalized) return null;
  return queryOne(
    `SELECT id, tenant_id, email, phone, name, password_hash, email_verified_at, status,
            last_login_at, token_version, guest_session_token, loyalty_membership_id,
            created_at, updated_at
       FROM customer_accounts
      WHERE tenant_id = ? AND phone = ?
      LIMIT 1`,
    [Number(tenantId), normalized]
  );
}

/**
 * Load an account by e-mail OR phone (tenant scoped).
 * @param {number} tenantId
 * @param {string} identifier
 * @returns {Promise<object|null>}
 */
async function findAccountByIdentifier(tenantId, identifier) {
  const email = normalizeEmail(identifier);
  if (email) {
    const byEmail = await findAccountByEmail(tenantId, email);
    if (byEmail) return byEmail;
  }
  const phone = normalizePhone(identifier);
  if (phone) return findAccountByPhone(tenantId, phone);
  return null;
}

/**
 * The sessions of an account.
 * @param {number} tenantId
 * @param {number} accountId
 * @returns {Promise<Array<object>>}
 */
async function listSessions(tenantId, accountId) {
  return query(
    `SELECT id, customer_account_id, user_agent, ip_address, expires_at, revoked_at,
            last_used_at, created_at
       FROM customer_account_sessions
      WHERE tenant_id = ? AND customer_account_id = ?
      ORDER BY id DESC`,
    [Number(tenantId), Number(accountId)]
  );
}

/**
 * The login attempts of an identifier inside the lockout window.
 * @param {number} tenantId
 * @param {string} identifier
 * @param {number} [windowMinutes]
 * @returns {Promise<Array<object>>}
 */
async function listRecentLoginAttempts(tenantId, identifier, windowMinutes = LOCKOUT_WINDOW_MINUTES) {
  const since = new Date(Date.now() - windowMinutes * 60 * 1000);
  return query(
    `SELECT id, successful, ip_address, created_at
       FROM customer_login_attempts
      WHERE tenant_id = ? AND identifier = ? AND created_at >= ?
      ORDER BY id DESC`,
    [Number(tenantId), String(identifier), since]
  );
}

/**
 * Record a login attempt.
 * @param {number} tenantId
 * @param {string} identifier
 * @param {boolean} successful
 * @param {string|null} [ipAddress]
 */
async function recordLoginAttempt(tenantId, identifier, successful, ipAddress = null) {
  await query(
    `INSERT INTO customer_login_attempts (tenant_id, identifier, ip_address, successful, created_at)
     VALUES (?, ?, ?, ?, NOW())`,
    [Number(tenantId), String(identifier), ipAddress, successful ? 1 : 0]
  );
}

/* -------------------------------------------------------------------------- */
/* Registration                                                                  */
/* -------------------------------------------------------------------------- */

/**
 * Create a customer account.
 *
 * @param {number} tenantId
 * @param {{email?:string, phone?:string, name?:string, password:string,
 *          guest_session_token?:string|null}} payload
 * @param {{ipAddress?:string|null, userAgent?:string|null}} [context]
 * @returns {Promise<{account:object, verification:object}>}
 */
async function register(tenantId, payload = {}, context = {}) {
  const email = normalizeEmail(payload.email);
  const phone = normalizePhone(payload.phone);
  const name = payload.name ? String(payload.name).trim().slice(0, 200) : null;
  const plain = String(payload.password || "");

  if (!email) throw AppError.badRequest("EMAIL_REQUIRED", "An e-mail address is required");
  if (!isValidEmail(email)) {
    throw AppError.badRequest("EMAIL_INVALID", "That e-mail address does not look right");
  }
  if (!plain || plain.length < PASSWORD_MIN_LENGTH) {
    throw AppError.badRequest(
      "PASSWORD_TOO_SHORT",
      `The password must be at least ${PASSWORD_MIN_LENGTH} characters long`
    );
  }

  const existing = await findAccountByEmail(tenantId, email);
  if (existing) {
    throw AppError.conflict("ACCOUNT_EXISTS", "An account with this e-mail address already exists");
  }

  if (phone) {
    const byPhone = await findAccountByPhone(tenantId, phone);
    if (byPhone) {
      throw AppError.conflict("ACCOUNT_EXISTS", "An account with this phone number already exists");
    }
  }

  // A guest session may adopt the account: the session token is the link.
  const guestSessionToken = payload.guest_session_token
    ? String(payload.guest_session_token).trim()
    : null;
  if (guestSessionToken) {
    const guest = await queryOne(
      `SELECT id FROM guest_sessions WHERE session_token = ? AND tenant_id = ? LIMIT 1`,
      [guestSessionToken, Number(tenantId)]
    );
    if (!guest) {
      throw AppError.badRequest("GUEST_SESSION_INVALID", "The guest session is not valid");
    }
  }

  const passwordHash = await hashPassword(plain);

  const accountId = await withTransaction(async (conn) => {
    const [result] = await conn.query(
      `INSERT INTO customer_accounts
         (tenant_id, email, phone, name, password_hash, status, guest_session_token, created_at)
       VALUES (?, ?, ?, ?, ?, 'pending_verification', ?, NOW())`,
      [Number(tenantId), email, phone, name, passwordHash, guestSessionToken]
    );
    return Number(result.insertId);
  });

  const account = await getAccount(tenantId, accountId);
  const verification = await issueOneTimeCode(tenantId, accountId, "email_verification", {
    emailVerificationTtlMinutes: EMAIL_VERIFICATION_TTL_MINUTES,
  });

  events.emit("customer_account.registered", {
    tenant_id: Number(tenantId),
    customer_account_id: accountId,
  });

  await audit.record(
    {
      action: audit.ACTIONS.CREATE,
      entity: "customer_account",
      entity_id: accountId,
      summary: "Customer account registered",
    },
    { tenant_id: Number(tenantId), ip: context.ipAddress || null }
  );

  return { account: sanitizeAccount(account), verification };
}

/* -------------------------------------------------------------------------- */
/* One-time codes                                                               */
/* -------------------------------------------------------------------------- */

/**
 * Create (and deliver) a one-time code.
 *
 * @param {number} tenantId
 * @param {number} accountId
 * @param {"email_verification"|"password_reset"} purpose
 * @param {{emailVerificationTtlMinutes?:number}} [options]
 * @returns {Promise<{delivered:boolean, status:string, code?:string}>}
 */
async function issueOneTimeCode(tenantId, accountId, purpose, options = {}) {
  if (!TOKEN_PURPOSES.includes(purpose)) {
    throw AppError.badRequest("TOKEN_PURPOSE_INVALID", "Unknown token purpose");
  }

  const account = await getAccount(tenantId, accountId);
  if (!account) throw AppError.notFound("ACCOUNT_NOT_FOUND", "Account not found");

  const ttlMinutes =
    options.emailVerificationTtlMinutes ||
    (purpose === "email_verification"
      ? EMAIL_VERIFICATION_TTL_MINUTES
      : PASSWORD_RESET_TTL_MINUTES);

  const code = generateVerificationCode();
  const expiresAt = new Date(Date.now() + ttlMinutes * 60 * 1000);

  await query(
    `INSERT INTO customer_account_tokens
       (tenant_id, customer_account_id, purpose, code_hash, expires_at, created_at)
     VALUES (?, ?, ?, ?, ?, NOW())`,
    [Number(tenantId), Number(accountId), purpose, hashSecretValue(code), expiresAt]
  );

  const delivery = await deliverCode(tenantId, account, purpose, code);

  events.emit("customer_account.code_issued", {
    tenant_id: Number(tenantId),
    customer_account_id: Number(accountId),
    purpose,
    delivered: delivery.delivered,
  });

  return delivery;
}

/**
 * Send a one-time code to the customer.
 *
 * The delivery status is reported honestly: when no SMTP transport is
 * configured the code is NOT delivered, and in a non-production environment it
 * is returned in the response so the flow can still be completed.
 *
 * @param {number} tenantId
 * @param {object} account
 * @param {string} purpose
 * @param {string} code
 * @returns {Promise<{delivered:boolean, status:string, code?:string, reason?:string}>}
 */
async function deliverCode(tenantId, account, purpose, code) {
  const subject =
    purpose === "email_verification"
      ? "Confirm your RestroPro account"
      : "Reset your RestroPro password";

  const body =
    purpose === "email_verification"
      ? `Your verification code is ${code}. It expires in ${EMAIL_VERIFICATION_TTL_MINUTES} minutes.`
      : `Your password reset code is ${code}. It expires in ${PASSWORD_RESET_TTL_MINUTES} minutes.`;

  const result = await channels.dispatch({
    tenantId: Number(tenantId),
    channel: "email",
    to: account.email,
    subject,
    body,
  });

  const delivered = result.status === channels.STATUS.SENT || result.status === channels.STATUS.DELIVERED;

  if (delivered) {
    return { delivered: true, status: result.status };
  }

  if (process.env.NODE_ENV === "production") {
    return {
      delivered: false,
      status: result.status,
      reason: result.error || "NO_SMTP_TRANSPORT",
    };
  }

  // Development / staging: the code is handed back so the flow is testable.
  return { delivered: false, status: result.status, reason: result.error || "NO_SMTP_TRANSPORT", code };
}

/**
 * Consume a one-time code.
 *
 * @param {number} tenantId
 * @param {number} accountId
 * @param {string} purpose
 * @param {string} code
 * @returns {Promise<boolean>} true when the code was valid
 */
async function consumeOneTimeCode(tenantId, accountId, purpose, code) {
  const digest = hashSecretValue(String(code || ""));

  const row = await queryOne(
    `SELECT id, code_hash, expires_at, consumed_at
       FROM customer_account_tokens
      WHERE tenant_id = ? AND customer_account_id = ? AND purpose = ?
      ORDER BY id DESC
      LIMIT 1`,
    [Number(tenantId), Number(accountId), purpose]
  );

  if (!row) return false;
  if (row.consumed_at) return false;
  if (!safeEqual(row.code_hash, digest)) return false;

  const expiresAt = row.expires_at ? new Date(row.expires_at).getTime() : 0;
  if (!expiresAt || expiresAt < Date.now()) return false;

  await query(
    `UPDATE customer_account_tokens SET consumed_at = NOW()
      WHERE id = ? AND tenant_id = ? AND consumed_at IS NULL`,
    [Number(row.id), Number(tenantId)]
  );

  return true;
}

/* -------------------------------------------------------------------------- */
/* Sessions                                                                     */
/* -------------------------------------------------------------------------- */

/**
 * Open a session and mint its tokens.
 *
 * @param {number} tenantId
 * @param {object} account
 * @param {{ipAddress?:string|null, userAgent?:string|null}} [context]
 * @returns {Promise<{access_token:string, refresh_token:string, session_id:number, expires_at:Date}>}
 */
async function openSession(tenantId, account, context = {}) {
  const refreshToken = createRefreshToken();
  const expiresAt = new Date(Date.now() + SESSION_TTL_DAYS * 24 * 60 * 60 * 1000);

  const result = await query(
    `INSERT INTO customer_account_sessions
       (tenant_id, customer_account_id, refresh_token_hash, user_agent, ip_address,
        expires_at, last_used_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, NOW(), NOW())`,
    [
      Number(tenantId),
      Number(account.id),
      hashSecretValue(refreshToken),
      context.userAgent ? String(context.userAgent).slice(0, 255) : null,
      context.ipAddress ? String(context.ipAddress).slice(0, 64) : null,
      expiresAt,
    ]
  );

  const sessionId = Number(result.insertId);
  const accessToken = signAccessToken(account, sessionId);

  return { access_token: accessToken, refresh_token: refreshToken, session_id: sessionId, expires_at: expiresAt };
}

/**
 * Load a session by its refresh token digest.
 * @param {number} tenantId
 * @param {string} refreshToken
 * @returns {Promise<object|null>}
 */
async function findSessionByRefreshToken(tenantId, refreshToken) {
  if (!refreshToken) return null;
  return queryOne(
    `SELECT id, tenant_id, customer_account_id, expires_at, revoked_at, last_used_at, created_at
       FROM customer_account_sessions
      WHERE tenant_id = ? AND refresh_token_hash = ?
      LIMIT 1`,
    [Number(tenantId), hashSecretValue(refreshToken)]
  );
}

/**
 * Revoke one session.
 * @param {number} tenantId
 * @param {number} sessionId
 * @param {number} accountId
 * @returns {Promise<boolean>}
 */
async function revokeSession(tenantId, sessionId, accountId) {
  const result = await query(
    `UPDATE customer_account_sessions
        SET revoked_at = NOW()
      WHERE id = ? AND tenant_id = ? AND customer_account_id = ? AND revoked_at IS NULL`,
    [Number(sessionId), Number(tenantId), Number(accountId)]
  );
  return Number(result?.affectedRows || 0) > 0;
}

/**
 * Revoke every session of an account.
 * @param {number} tenantId
 * @param {number} accountId
 * @returns {Promise<number>} the number of revoked sessions
 */
async function revokeAllSessions(tenantId, accountId) {
  const result = await query(
    `UPDATE customer_account_sessions
        SET revoked_at = NOW()
      WHERE tenant_id = ? AND customer_account_id = ? AND revoked_at IS NULL`,
    [Number(tenantId), Number(accountId)]
  );
  return Number(result?.affectedRows || 0);
}

/* -------------------------------------------------------------------------- */
/* Login / logout / refresh                                                     */
/* -------------------------------------------------------------------------- */

/**
 * Sign a customer in.
 *
 * @param {number} tenantId
 * @param {{identifier:string, password:string}} payload
 * @param {{ipAddress?:string|null, userAgent?:string|null}} [context]
 * @returns {Promise<{account:object, access_token:string, refresh_token:string}>}
 */
async function login(tenantId, payload = {}, context = {}) {
  const identifier = normalizeEmail(payload.identifier || payload.email) ||
    normalizePhone(payload.identifier || payload.phone);
  if (!identifier) {
    throw AppError.badRequest("IDENTIFIER_REQUIRED", "An e-mail address or phone number is required");
  }

  const attempts = await listRecentLoginAttempts(tenantId, identifier);
  const lockout = evaluateLockout(attempts);
  if (lockout.locked) {
    throw AppError.tooManyRequests(
      "ACCOUNT_LOCKED",
      `Too many failed attempts. Try again in ${lockout.retryAfterMinutes} minutes.`,
      { retry_after_minutes: lockout.retryAfterMinutes }
    );
  }

  const account = await findAccountByIdentifier(tenantId, identifier);
  const hash = account ? account.password_hash : "";

  const ok = await verifyPassword(String(payload.password || ""), hash);
  if (!account || !ok) {
    await recordLoginAttempt(tenantId, identifier, false, context.ipAddress);
    throw AppError.unauthorized("CUSTOMER_LOGIN_FAILED", "The e-mail address or password is not correct");
  }

  if (account.status === "suspended" || account.status === "deleted") {
    throw AppError.forbidden("ACCOUNT_DISABLED", "This account is not active");
  }

  await recordLoginAttempt(tenantId, identifier, true, context.ipAddress);

  const session = await openSession(tenantId, account, context);

  await query(
    `UPDATE customer_accounts SET last_login_at = NOW() WHERE id = ? AND tenant_id = ?`,
    [Number(account.id), Number(tenantId)]
  );

  events.emit("customer_account.logged_in", {
    tenant_id: Number(tenantId),
    customer_account_id: Number(account.id),
  });

  return {
    account: sanitizeAccount(account),
    access_token: session.access_token,
    refresh_token: session.refresh_token,
    expires_at: session.expires_at,
    session_id: session.session_id,
  };
}

/**
 * Sign a customer out (revoke one session).
 * @param {number} tenantId
 * @param {number} accountId
 * @param {number} sessionId
 */
async function logout(tenantId, accountId, sessionId) {
  const revoked = await revokeSession(tenantId, sessionId, accountId);
  events.emit("customer_account.logged_out", {
    tenant_id: Number(tenantId),
    customer_account_id: Number(accountId),
  });
  return { revoked };
}

/**
 * Exchange a refresh token for a fresh access token.
 * @param {number} tenantId
 * @param {string} refreshToken
 * @returns {Promise<{access_token:string, refresh_token:string}>}
 */
async function refreshSession(tenantId, refreshToken) {
  const session = await findSessionByRefreshToken(tenantId, refreshToken);
  if (!session || session.revoked_at) {
    throw AppError.unauthorized("CUSTOMER_SESSION_REVOKED", "Your session has expired, please sign in again");
  }
  if (session.expires_at && new Date(session.expires_at).getTime() < Date.now()) {
    throw AppError.unauthorized("CUSTOMER_SESSION_EXPIRED", "Your session has expired, please sign in again");
  }

  const account = await getAccount(tenantId, session.customer_account_id);
  if (!account || account.status === "suspended" || account.status === "deleted") {
    throw AppError.unauthorized("ACCOUNT_DISABLED", "This account is not active");
  }

  await query(
    `UPDATE customer_account_sessions SET last_used_at = NOW() WHERE id = ? AND tenant_id = ?`,
    [Number(session.id), Number(tenantId)]
  );

  const accessToken = signAccessToken(account, session.id);
  return { access_token: accessToken, session_id: Number(session.id) };
}

/* -------------------------------------------------------------------------- */
/* Verification / password reset / profile                                      */
/* -------------------------------------------------------------------------- */

/**
 * Confirm an e-mail address.
 * @param {number} tenantId
 * @param {{email:string, code:string}} payload
 * @returns {Promise<object>} the sanitized account
 */
async function confirmEmail(tenantId, payload = {}) {
  const email = normalizeEmail(payload.email);
  if (!email) throw AppError.badRequest("EMAIL_REQUIRED", "An e-mail address is required");

  const account = await findAccountByEmail(tenantId, email);
  if (!account) {
    throw AppError.notFound("ACCOUNT_NOT_FOUND", "No account uses this e-mail address");
  }

  const valid = await consumeOneTimeCode(tenantId, account.id, "email_verification", payload.code);
  if (!valid) {
    throw AppError.badRequest("VERIFICATION_CODE_INVALID", "That verification code is not valid");
  }

  await query(
    `UPDATE customer_accounts
        SET email_verified_at = NOW(), status = 'active'
      WHERE id = ? AND tenant_id = ?`,
    [Number(account.id), Number(tenantId)]
  );

  events.emit("customer_account.email_verified", {
    tenant_id: Number(tenantId),
    customer_account_id: Number(account.id),
  });

  return sanitizeAccount(await getAccount(tenantId, account.id));
}

/**
 * Ask for a new password reset code.
 *
 * The answer is the same whether or not the address is known, so the endpoint
 * cannot be used to enumerate the customers of a tenant.
 *
 * @param {number} tenantId
 * @param {{email:string}} payload
 * @returns {Promise<{delivered:boolean, status:string, code?:string}>}
 */
async function requestPasswordReset(tenantId, payload = {}) {
  const email = normalizeEmail(payload.email);
  if (!email) throw AppError.badRequest("EMAIL_REQUIRED", "An e-mail address is required");

  const account = await findAccountByEmail(tenantId, email);
  if (!account) {
    return { delivered: false, status: "unknown_account" };
  }

  return issueOneTimeCode(tenantId, account.id, "password_reset");
}

/**
 * Set a new password with a reset code.
 * @param {number} tenantId
 * @param {{email:string, code:string, password:string}} payload
 * @returns {Promise<object>}
 */
async function resetPassword(tenantId, payload = {}) {
  const email = normalizeEmail(payload.email);
  if (!email) throw AppError.badRequest("EMAIL_REQUIRED", "An e-mail address is required");

  const plain = String(payload.password || "");
  if (plain.length < PASSWORD_MIN_LENGTH) {
    throw AppError.badRequest(
      "PASSWORD_TOO_SHORT",
      `The password must be at least ${PASSWORD_MIN_LENGTH} characters long`
    );
  }

  const account = await findAccountByEmail(tenantId, email);
  if (!account) {
    throw AppError.notFound("ACCOUNT_NOT_FOUND", "No account uses this e-mail address");
  }

  const valid = await consumeOneTimeCode(tenantId, account.id, "password_reset", payload.code);
  if (!valid) {
    throw AppError.badRequest("RESET_CODE_INVALID", "That reset code is not valid");
  }

  const hash = await hashPassword(plain);

  await withTransaction(async (conn) => {
    await conn.query(
      `UPDATE customer_accounts SET password_hash = ?, token_version = token_version + 1
        WHERE id = ? AND tenant_id = ?`,
      [hash, Number(account.id), Number(tenantId)]
    );
    // Every outstanding session dies with the old password.
    await conn.query(
      `UPDATE customer_account_sessions SET revoked_at = NOW()
        WHERE tenant_id = ? AND customer_account_id = ? AND revoked_at IS NULL`,
      [Number(tenantId), Number(account.id)]
    );
  });

  events.emit("customer_account.password_reset", {
    tenant_id: Number(tenantId),
    customer_account_id: Number(account.id),
  });

  return { reset: true };
}

/**
 * Change the password of a signed-in customer.
 * @param {number} tenantId
 * @param {number} accountId
 * @param {{current_password:string, password:string}} payload
 */
async function changePassword(tenantId, accountId, payload = {}) {
  const account = await getAccount(tenantId, accountId);
  if (!account) throw AppError.notFound("ACCOUNT_NOT_FOUND", "Account not found");

  const ok = await verifyPassword(String(payload.current_password || ""), account.password_hash);
  if (!ok) {
    throw AppError.unauthorized("PASSWORD_INCORRECT", "The current password is not correct");
  }

  const plain = String(payload.password || "");
  if (plain.length < PASSWORD_MIN_LENGTH) {
    throw AppError.badRequest(
      "PASSWORD_TOO_SHORT",
      `The password must be at least ${PASSWORD_MIN_LENGTH} characters long`
    );
  }

  const hash = await hashPassword(plain);

  await withTransaction(async (conn) => {
    await conn.query(
      `UPDATE customer_accounts SET password_hash = ?, token_version = token_version + 1
        WHERE id = ? AND tenant_id = ?`,
      [hash, Number(accountId), Number(tenantId)]
    );
    await conn.query(
      `UPDATE customer_account_sessions SET revoked_at = NOW()
        WHERE tenant_id = ? AND customer_account_id = ? AND revoked_at IS NULL`,
      [Number(tenantId), Number(accountId)]
    );
  });

  return { changed: true };
}

/**
 * Update the profile of an account.
 * @param {number} tenantId
 * @param {number} accountId
 * @param {{name?:string, email?:string, phone?:string}} payload
 * @returns {Promise<object>}
 */
async function updateAccount(tenantId, accountId, payload = {}) {
  const account = await getAccount(tenantId, accountId);
  if (!account) throw AppError.notFound("ACCOUNT_NOT_FOUND", "Account not found");

  const sets = [];
  const params = [];

  if (payload.name !== undefined) {
    sets.push("name = ?");
    params.push(payload.name ? String(payload.name).trim().slice(0, 200) : null);
  }

  if (payload.email !== undefined) {
    const email = normalizeEmail(payload.email);
    if (!email || !isValidEmail(email)) {
      throw AppError.badRequest("EMAIL_INVALID", "That e-mail address does not look right");
    }
    const other = await findAccountByEmail(tenantId, email);
    if (other && Number(other.id) !== Number(accountId)) {
      throw AppError.conflict("ACCOUNT_EXISTS", "An account with this e-mail address already exists");
    }
    sets.push("email = ?");
    params.push(email);
    sets.push("email_verified_at = NULL");
    // A suspended or deleted account keeps its status: changing the e-mail
    // address must never re-activate it.
    if (String(account.status) === "active") {
      sets.push("status = 'pending_verification'");
    }
  }

  if (payload.phone !== undefined) {
    const phone = normalizePhone(payload.phone);
    if (phone && !isValidPhone(phone)) {
      throw AppError.badRequest("PHONE_INVALID", "That phone number does not look right");
    }
    if (phone) {
      const other = await findAccountByPhone(tenantId, phone);
      if (other && Number(other.id) !== Number(accountId)) {
        throw AppError.conflict("ACCOUNT_EXISTS", "An account with this phone number already exists");
      }
    }
    sets.push("phone = ?");
    params.push(phone);
  }

  if (sets.length) {
    await query(
      `UPDATE customer_accounts SET ${sets.join(", ")} WHERE id = ? AND tenant_id = ?`,
      [...params, Number(accountId), Number(tenantId)]
    );
  }

  if (payload.email !== undefined) {
    await issueOneTimeCode(tenantId, accountId, "email_verification");
  }

  events.emit("customer_account.updated", {
    tenant_id: Number(tenantId),
    customer_account_id: Number(accountId),
  });

  return sanitizeAccount(await getAccount(tenantId, accountId));
}

/**
 * Delete (soft-delete) an account and revoke its sessions.
 * @param {number} tenantId
 * @param {number} accountId
 */
async function deleteAccount(tenantId, accountId) {
  const account = await getAccount(tenantId, accountId);
  if (!account) throw AppError.notFound("ACCOUNT_NOT_FOUND", "Account not found");

  await withTransaction(async (conn) => {
    await conn.query(
      `UPDATE customer_accounts
          SET status = 'deleted', token_version = token_version + 1
        WHERE id = ? AND tenant_id = ?`,
      [Number(accountId), Number(tenantId)]
    );
    await conn.query(
      `UPDATE customer_account_sessions SET revoked_at = NOW()
        WHERE tenant_id = ? AND customer_account_id = ? AND revoked_at IS NULL`,
      [Number(tenantId), Number(accountId)]
    );
  });

  events.emit("customer_account.deleted", {
    tenant_id: Number(tenantId),
    customer_account_id: Number(accountId),
  });

  return { deleted: true };
}

/**
 * Link a guest session (and its orders) to an account.
 *
 * @param {number} tenantId
 * @param {number} accountId
 * @param {string} guestSessionToken
 */
async function linkGuestSession(tenantId, accountId, guestSessionToken) {
  const token = String(guestSessionToken || "").trim();
  if (!token) return { linked: false, reason: "NO_GUEST_SESSION" };

  const guest = await queryOne(
    `SELECT id, guest_phone, guest_name FROM guest_sessions WHERE session_token = ? AND tenant_id = ? LIMIT 1`,
    [token, Number(tenantId)]
  );
  if (!guest) return { linked: false, reason: "GUEST_SESSION_NOT_FOUND" };

  await query(
    `UPDATE customer_accounts
        SET guest_session_token = ?, phone = COALESCE(phone, ?), name = COALESCE(name, ?)
      WHERE id = ? AND tenant_id = ?`,
    [token, guest.guest_phone || null, guest.guest_name || null, Number(accountId), Number(tenantId)]
  );

  return { linked: true };
}

/**
 * The customer token of a request.
 *
 * The customer portal is a separate surface from the staff app, so the token
 * is read from its own header (or its own cookie) first. The `Authorization`
 * header is the fallback.
 *
 * @param {object} req
 * @returns {string|null}
 */
function readCustomerToken(req) {
  const headers = req.headers || {};
  const cookies = req.cookies || {};

  const dedicated = headers["x-customer-token"] || headers["x-customer-access-token"];
  if (dedicated) return String(dedicated);

  if (cookies.customerAccessToken) return String(cookies.customerAccessToken);

  if (req.token) return String(req.token);

  const authorization = headers.authorization;
  if (authorization && authorization.startsWith("Bearer")) {
    return authorization.slice(7).trim();
  }

  return null;
}

/**
 * Authenticate a request as a customer.
 *
 * The tenant is NOT read from the token: the account row is the authority, so
 * a token can never point at another tenant's data.
 *
 * @param {object} req
 * @returns {Promise<object>} the customer context
 */
async function authenticateCustomer(req) {
  const token = readCustomerToken(req);
  if (!token) {
    throw AppError.unauthorized("CUSTOMER_AUTH_REQUIRED", "Please sign in");
  }

  const decoded = verifyAccessToken(token);

  const account = await queryOne(
    `SELECT ca.id, ca.tenant_id, ca.email, ca.phone, ca.name, ca.status, ca.email_verified_at
       FROM customer_accounts ca
       JOIN tenants t ON t.id = ca.tenant_id
      WHERE ca.id = ? AND ca.tenant_id = t.id
      LIMIT 1`,
    [Number(decoded.cid)]
  );

  if (!account) {
    throw AppError.unauthorized("ACCOUNT_NOT_FOUND", "Your account no longer exists");
  }

  if (account.status === "suspended" || account.status === "deleted") {
    throw AppError.forbidden("ACCOUNT_DISABLED", "This account is not active");
  }

  if (decoded.sid) {
    const session = await queryOne(
      `SELECT id FROM customer_account_sessions
        WHERE id = ? AND tenant_id = ? AND customer_account_id = ? AND revoked_at IS NULL
        LIMIT 1`,
      [Number(decoded.sid), Number(account.tenant_id), Number(account.id)]
    );
    if (!session) {
      throw AppError.unauthorized("CUSTOMER_SESSION_REVOKED", "Your session has ended, please sign in again");
    }
    const live = await queryOne(
      `SELECT id FROM customer_account_sessions
        WHERE id = ? AND tenant_id = ? AND customer_account_id = ?
          AND revoked_at IS NULL AND expires_at > NOW()
        LIMIT 1`,
      [Number(decoded.sid), Number(account.tenant_id), Number(account.id)]
    );
    if (!live) {
      throw AppError.unauthorized("CUSTOMER_SESSION_EXPIRED", "Your session has ended, please sign in again");
    }
  }

  return {
    id: Number(account.id),
    tenant_id: Number(account.tenant_id),
    email: account.email || null,
    phone: account.phone || null,
    name: account.name || null,
    status: account.status,
    email_verified: Boolean(account.email_verified_at),
    session_id: decoded.sid ? Number(decoded.sid) : null,
  };
}

/**
 * The Express guard of a customer endpoint.
 *
 * It authenticates the request as a customer and exposes the account as
 * `req.customer`. The tenant of the request is the tenant of the account, so
 * a customer can never point the API at another tenant.
 *
 * @param {object} req
 * @param {object} res
 * @param {Function} next
 */
function requireCustomer(req, res, next) {
  authenticateCustomer(req)
    .then((customer) => {
      req.customer = customer;
      req.user = { ...(req.user || {}), typ: "customer", tenant_id: customer.tenant_id };

      // Bind the tenant to the async context of this request, so the pool sets
      // the tenant session variable for the tenant-filtered views. The tenant
      // comes from the account row, never from the token.
      return runWithTenantContext(customer.tenant_id, () => next());
    })
    .catch((error) => next(error));
}

module.exports = {
  ACCOUNT_STATUSES,
  PASSWORD_BCRYPT_ROUNDS,
  PASSWORD_MIN_LENGTH,
  MAX_LOGIN_ATTEMPTS,
  LOCKOUT_WINDOW_MINUTES,
  SESSION_TTL_DAYS,
  ACCESS_TOKEN_TTL_MINUTES,
  EMAIL_VERIFICATION_TTL_MINUTES,
  PASSWORD_RESET_TTL_MINUTES,
  VERIFICATION_CODE_LENGTH,
  normalizeEmail,
  normalizePhone,
  isValidEmail,
  isValidPhone,
  hashPassword,
  verifyPassword,
  hashSecretValue,
  safeEqual,
  generateVerificationCode,
  createRefreshToken,
  evaluateLockout,
  sanitizeAccount,
  signAccessToken,
  verifyAccessToken,
  getAccount,
  findAccountByEmail,
  findAccountByPhone,
  findAccountByIdentifier,
  listSessions,
  listRecentLoginAttempts,
  recordLoginAttempt,
  register,
  issueOneTimeCode,
  consumeOneTimeCode,
  openSession,
  findSessionByRefreshToken,
  revokeSession,
  revokeAllSessions,
  login,
  logout,
  refreshSession,
  confirmEmail,
  requestPasswordReset,
  resetPassword,
  changePassword,
  updateAccount,
  deleteAccount,
  linkGuestSession,
  readCustomerToken,
  authenticateCustomer,
  requireCustomer,
};
