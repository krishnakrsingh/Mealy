/**
 * Authentication / authorisation regression test.
 *
 * Every route declared in `src/routes/*.routes.js` is parsed (including the
 * `...middlewareArray` spreads) and its guard chain is inspected.
 *
 * Rules enforced:
 *   1. Every MUTATING route (POST / PUT / PATCH / DELETE) is behind
 *      `isLoggedIn` **and** an authentication guard (`isAuthenticated` for
 *      staff, `requireCustomer` for the customer surface).
 *   2. Every MUTATING route in a file that defines scopes is behind
 *      `authorize([...])` (directly or through a local middleware variable).
 *   3. Every mutating route validates its input with `validate([...])` unless
 *      its file belongs to `LEGACY_UNVALIDATED_FILES` (the pre-Phase-1 routes
 *      that validate inside the controller instead).
 *   4. Every read route is behind `isLoggedIn` (guest/public reads are listed
 *      explicitly).
 *
 * The exceptions are listed below with a written justification. A new route
 * that is not listed FAILS the build.
 */

"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");

const { SRC_DIR, walkFiles, rel, parseRoutes } = require("./_scanner");

const ROUTES_DIR = path.join(SRC_DIR, "routes");
const MUTATING = new Set(["POST", "PUT", "PATCH", "DELETE"]);

/**
 * Mutating routes that are intentionally reachable without a staff session.
 */
const PUBLIC_MUTATING_ROUTES = {
  "src/routes/support.routes.js:14": "The public contact form of the marketing site Ã¢â‚¬â€ it opens a platform conversation.",
  "src/routes/account-identity.routes.js:17": "Account registration Ã¢â‚¬â€ the credential IS the body.",
  "src/routes/account-identity.routes.js:27": "Account sign in Ã¢â‚¬â€ the credential IS the body.",
  "src/routes/account-identity.routes.js:39": "Account 2FA verification Ã¢â‚¬â€ authenticated by the single-use challenge token from sign in.",
  "src/routes/account-identity.routes.js:48": "Account forgot password Ã¢â‚¬â€ sends a reset mail.",
  "src/routes/account-identity.routes.js:54": "Account reset password Ã¢â‚¬â€ authenticated by the emailed token.",
  "src/routes/account-identity.routes.js:63": "Account e-mail verification Ã¢â‚¬â€ authenticated by the emailed token.",
  "src/routes/two-factor.routes.js:61": "The second step of the sign in Ã¢â‚¬â€ authenticated by the challenge token.",
  "src/routes/auth.routes.js:11": "Sign in Ã¢â‚¬â€ the credential exchange itself.",
  "src/routes/auth.routes.js:16": "Sign up Ã¢â‚¬â€ creates the first admin of a tenant.",
  "src/routes/auth.routes.js:22": "Refresh token exchange Ã¢â‚¬â€ authenticated by the refresh token.",
  "src/routes/auth.routes.js:26": "Forgot password Ã¢â‚¬â€ sends a reset mail.",
  "src/routes/auth.routes.js:27": "Reset password Ã¢â‚¬â€ authenticated by the emailed token.",
  "src/routes/auth.routes.js:33": "Stripe webhook Ã¢â‚¬â€ authenticated by the Stripe signature.",
  "src/routes/auth.routes.js:34": "Paystack webhook Ã¢â‚¬â€ authenticated by the Paystack signature.",
  "src/routes/superadmin.routes.js:7": "Superadmin sign in.",
  "src/routes/superadmin.routes.js:8": "Superadmin sign out Ã¢â‚¬â€ refresh token only.",
  "src/routes/superadmin.routes.js:9": "Superadmin refresh Ã¢â‚¬â€ refresh token only.",
  "src/routes/delivery.routes.js:75": "Aggregator webhook Ã¢â‚¬â€ authenticated by an HMAC signature.",
  "src/routes/delivery.routes.js:86": "Public delivery order Ã¢â‚¬â€ unauthenticated storefront channel.",
  "src/routes/guest.routes.js:80": "Guest session Ã¢â‚¬â€ public guest API.",
  "src/routes/guest.routes.js:82": "Guest cart Ã¢â‚¬â€ public guest API.",
  "src/routes/guest.routes.js:83": "Guest cart quote Ã¢â‚¬â€ public guest API.",
  "src/routes/kiosk.routes.js:48": "Kiosk session Ã¢â‚¬â€ the public self service screen of the tenant.",
  "src/routes/kiosk.routes.js:61": "Kiosk cart quote Ã¢â‚¬â€ scoped by the kiosk session token.",
  "src/routes/kiosk.routes.js:68": "Kiosk cart Ã¢â‚¬â€ scoped by the kiosk session token.",
  "src/routes/kiosk.routes.js:75": "Kiosk order Ã¢â‚¬â€ scoped by the kiosk session token, rate limited, server repriced.",
  "src/routes/kiosk.routes.js:86": "Kiosk session end Ã¢â‚¬â€ scoped by the kiosk session token.",
  "src/routes/customer-accounts.routes.js:75": "Customer registration Ã¢â‚¬â€ the public customer account sign-up, rate limited and locked out.",
  "src/routes/customer-accounts.routes.js:89": "Customer sign in Ã¢â‚¬â€ the credential exchange itself, rate limited and locked out.",
  "src/routes/customer-accounts.routes.js:100": "Customer token refresh Ã¢â‚¬â€ authenticated by the refresh token.",
  "src/routes/customer-accounts.routes.js:110": "Customer e-mail verification Ã¢â‚¬â€ authenticated by the one-time code.",
  "src/routes/customer-accounts.routes.js:121": "Customer verification resend Ã¢â‚¬â€ rate limited, does not disclose whether the address exists.",
  "src/routes/customer-accounts.routes.js:128": "Customer password reset request Ã¢â‚¬â€ rate limited, does not disclose whether the address exists.",
  "src/routes/customer-accounts.routes.js:135": "Customer password reset Ã¢â‚¬â€ authenticated by the one-time code.",
  "src/routes/guest.routes.js:92": "Table PIN verification Ã¢â‚¬â€ rate limited, PIN only.",
  "src/routes/guest.routes.js:102": "Guest order edit Ã¢â‚¬â€ scoped by the guest session token.",
  "src/routes/guest.routes.js:103": "Guest order cancel Ã¢â‚¬â€ scoped by the guest session token.",
  "src/routes/guest.routes.js:106": "Call waiter Ã¢â‚¬â€ public guest API.",
  "src/routes/guest.routes.js:109": "Guest hold Ã¢â‚¬â€ public guest API.",
  "src/routes/guest.routes.js:111": "Restore a held order Ã¢â‚¬â€ public guest API.",
  "src/routes/guest.routes.js:114": "Guest checkout Ã¢â‚¬â€ public guest API.",
  "src/routes/guest.routes.js:116": "Confirm a guest checkout Ã¢â‚¬â€ public guest API.",
  "src/routes/guest.routes.js:119": "Payment provider webhook Ã¢â‚¬â€ authenticated by the provider signature.",
  "src/routes/guest.routes.js:120": "Payment provider webhook Ã¢â‚¬â€ authenticated by the provider signature.",
  "src/routes/loyalty.routes.js:235": "Public loyalty enrolment Ã¢â‚¬â€ public storefront channel.",
  "src/routes/print-jobs.routes.js:45": "LAN print agent heartbeat Ã¢â‚¬â€ authenticated by the agent token.",
  "src/routes/print-jobs.routes.js:46": "LAN print agent completion Ã¢â‚¬â€ authenticated by the agent token.",
  "src/routes/qrmenu.routes.js:99": "QR guest session Ã¢â‚¬â€ public guest API.",
  "src/routes/qrmenu.routes.js:111": "QR cart quote Ã¢â‚¬â€ public guest API.",
  "src/routes/qrmenu.routes.js:121": "QR place order Ã¢â‚¬â€ public guest API, rate limited, server repriced.",
  "src/routes/qrmenu.routes.js:139": "QR feedback Ã¢â‚¬â€ public guest API, rate limited.",
  "src/routes/reservations-v2.routes.js:63": "Public booking Ã¢â‚¬â€ public storefront channel.",
  "src/routes/reservations-v2.routes.js:81": "Cancel a public booking Ã¢â‚¬â€ scoped by the booking token.",
  "src/routes/staff-invites.routes.js:25": "Accept a staff invite Ã¢â‚¬â€ authenticated by the invite token.",
  "src/routes/waitlist.routes.js:49": "Public waitlist join Ã¢â‚¬â€ public storefront channel.",
};

/**
 * Read routes that are intentionally public.
 */
const PUBLIC_READ_ROUTES = {
  "src/routes/delivery.routes.js:85": "Public delivery tracking Ã¢â‚¬â€ scoped by the order token.",
  "src/routes/display.routes.js:51": "Customer-facing display board — the counter screen; the payload carries the token and the state only.",
  "src/routes/display.routes.js:63": "Customer-facing display now-serving board — the counter screen; the payload carries the token only.",
  "src/routes/guest.routes.js:81": "Guest session read Ã¢â‚¬â€ scoped by the session token.",
  "src/routes/kiosk.routes.js:59": "Kiosk menu read Ã¢â‚¬â€ scoped by the kiosk session token.",
  "src/routes/guest.routes.js:86": "Guest table status Ã¢â‚¬â€ public guest API.",
  "src/routes/guest.routes.js:100": "Guest order list Ã¢â‚¬â€ scoped by the session token.",
  "src/routes/guest.routes.js:101": "Guest order read Ã¢â‚¬â€ scoped by the session token.",
  "src/routes/guest.routes.js:110": "Guest holds Ã¢â‚¬â€ scoped by the session token.",
  "src/routes/guest.routes.js:115": "Guest checkout read Ã¢â‚¬â€ scoped by the checkout token.",
  "src/routes/plans.routes.js:27": "Public plan catalogue Ã¢â‚¬â€ the pricing page.",
  "src/routes/plans.routes.js:28": "Public country/currency list Ã¢â‚¬â€ used by the sign-up form.",
  "src/routes/print-jobs.routes.js:44": "LAN print agent poll Ã¢â‚¬â€ authenticated by the agent token.",
  "src/routes/qrmenu.routes.js:95": "Public QR menu configuration.",
  "src/routes/qrmenu.routes.js:97": "Public QR menu.",
  "src/routes/public-receipt.routes.js:27": "Public receipt Ã¢â‚¬â€ scoped by the signed, expiring receipt token.",
  "src/routes/reservations-v2.routes.js:79": "Public availability Ã¢â‚¬â€ public storefront channel.",
  "src/routes/reservations-v2.routes.js:80": "Public booking read Ã¢â‚¬â€ scoped by the booking token.",
  "src/routes/staff-invites.routes.js:19": "Invite preview Ã¢â‚¬â€ authenticated by the invite token.",
  "src/routes/public-menu.routes.js:49": "Public marketing menu Ã¢â‚¬â€ read-only, rate limited, tenant visibility flag.",
  "src/routes/public-menu.routes.js:59": "Public embed payload Ã¢â‚¬â€ read-only, same visibility rules as the menu.",
  "src/routes/token-board.routes.js:40": "Public token board Ã¢â‚¬â€ read-only counters, no prices, no customer names.",
  "src/routes/token-board.routes.js:50": "Token board verify Ã¢â‚¬â€ read-only, display-token scoped.",
};

/**
 * Mutating routes that deliberately do not call `validate([...])` but the
 * request is fully validated by a signature / token / controller check.
 */
const NO_VALIDATION_ROUTES = {
  "src/routes/auth.routes.js:11": "Credentials are presence-checked in the controller.",
  "src/routes/auth.routes.js:16": "Credentials are presence-checked in the controller.",
  "src/routes/auth.routes.js:22": "Refresh token is verified by hasRefreshToken.",
  "src/routes/auth.routes.js:26": "Only an email address is required; checked in the controller.",
  "src/routes/auth.routes.js:27": "The token is the credential; checked in the controller.",
  "src/routes/auth.routes.js:33": "Webhook payloads are provider signed, not user input.",
  "src/routes/auth.routes.js:34": "Webhook payloads are provider signed, not user input.",
  "src/routes/superadmin.routes.js:7": "Credentials are checked in the controller.",
  "src/routes/superadmin.routes.js:8": "Refresh token only.",
  "src/routes/superadmin.routes.js:9": "Refresh token only.",
  "src/routes/delivery.routes.js:75": "Webhook payloads are provider signed.",
  "src/routes/print-jobs.routes.js:45": "Agent heartbeat carries no user input.",
  "src/routes/print-jobs.routes.js:46": "The id is validated; the body carries no free-form input.",
  "src/routes/payments.routes.js:391": "Provider webhook Ã¢â‚¬â€ the payload is provider signed.",
  "src/routes/guest.routes.js:80": "Guest session payload is validated in the controller.",
  "src/routes/guest.routes.js:82": "Guest cart payload is validated in the controller.",
  "src/routes/guest.routes.js:83": "Cart items are validated in the controller.",
  "src/routes/guest.routes.js:92": "The PIN is validated in the controller.",
  "src/routes/guest.routes.js:102": "Guest order edit payload is validated in the controller.",
  "src/routes/guest.routes.js:103": "No free-form payload.",
  "src/routes/guest.routes.js:106": "Validated in the controller.",
  "src/routes/guest.routes.js:109": "Validated in the controller.",
  "src/routes/guest.routes.js:111": "No free-form payload.",
  "src/routes/guest.routes.js:114": "Cart items are validated in the controller.",
  "src/routes/guest.routes.js:116": "No free-form payload.",
  "src/routes/guest.routes.js:119": "Webhook payloads are provider signed.",
  "src/routes/guest.routes.js:120": "Webhook payloads are provider signed.",
  "src/routes/qrmenu.routes.js:99": "Guest session payload is validated in the controller.",
  "src/routes/qrmenu.routes.js:111": "Cart items are validated in the controller.",
  "src/routes/qrmenu.routes.js:121": "Cart items are validated in the controller.",
  "src/routes/qrmenu.routes.js:139": "Feedback payload is validated in the controller.",
  "src/routes/loyalty.routes.js:235": "Validated in the controller.",
  "src/routes/reservations-v2.routes.js:63": "Validated in the controller.",
  "src/routes/reservations-v2.routes.js:81": "No free-form payload.",
  "src/routes/staff-invites.routes.js:25": "The invite token is the credential.",
  "src/routes/waitlist.routes.js:49": "Validated in the controller.",
  "src/routes/marketplace.routes.js:335": "Multipart banner upload — the file type and size are checked in the controller.",
};

/**
 * Route files whose mutating routes predate the express-validator layer and
 * validate inside the controller instead. New routes in the Phase-1 areas must
 * use `validate([...])`; the files below are the known legacy exceptions.
 */
const LEGACY_UNVALIDATED_FILES = new Set([
  "src/routes/auth.routes.js",
  "src/routes/customer.routes.js",
  "src/routes/delivery.routes.js",
  "src/routes/feature-flags.routes.js",
  "src/routes/gst.routes.js",
  "src/routes/guest.routes.js",
  "src/routes/inventory.routes.js",
  "src/routes/invoice.routes.js",
  "src/routes/kitchen.routes.js",
  "src/routes/menu_item.routes.js",
  "src/routes/notifications.routes.js",
  "src/routes/orders.routes.js",
  "src/routes/plans.routes.js",
  "src/routes/pos.routes.js",
  "src/routes/print-jobs.routes.js",
  "src/routes/qrmenu.routes.js",
  "src/routes/reservation.routes.js",
  "src/routes/reservations-v2.routes.js",
  "src/routes/roles.routes.js",
  "src/routes/settings.routes.js",
  "src/routes/staff-invites.routes.js",
  "src/routes/superadmin.routes.js",
  "src/routes/tables.routes.js",
]);

/**
 * Mutating routes in a scope-aware file that are not behind `authorize([...])`.
 */
const SCOPE_EXEMPT_ROUTES = {
  "src/routes/support.routes.js:14": "The public contact form of the marketing site.",
  "src/routes/auth.routes.js:11": "Sign in.",
  "src/routes/auth.routes.js:16": "Sign up.",
  "src/routes/auth.routes.js:21": "Sign out Ã¢â‚¬â€ session scoped, no staff scope needed.",
  "src/routes/auth.routes.js:22": "Refresh token.",
  "src/routes/auth.routes.js:23": "Remove a device Ã¢â‚¬â€ session scoped.",
  "src/routes/auth.routes.js:26": "Forgot password.",
  "src/routes/auth.routes.js:27": "Reset password.",
  "src/routes/auth.routes.js:30": "Cancel the subscription Ã¢â‚¬â€ session scoped.",
  "src/routes/auth.routes.js:32": "Stripe product lookup Ã¢â‚¬â€ session scoped.",
  "src/routes/auth.routes.js:33": "Stripe webhook.",
  "src/routes/auth.routes.js:34": "Paystack webhook.",
  "src/routes/superadmin.routes.js:7": "Superadmin sign in.",
  "src/routes/superadmin.routes.js:8": "Superadmin sign out.",
  "src/routes/superadmin.routes.js:9": "Superadmin refresh.",
  "src/routes/account-identity.routes.js:17": "Account registration.",
  "src/routes/account-identity.routes.js:27": "Account sign in.",
  "src/routes/account-identity.routes.js:39": "Account 2FA verification - the challenge token is the credential.",
  "src/routes/account-identity.routes.js:48": "Forgot password.",
  "src/routes/account-identity.routes.js:54": "Reset password.",
  "src/routes/account-identity.routes.js:63": "E-mail verification.",
  "src/routes/account-identity.routes.js:73": "Account sign out - session scoped, no staff scope needed.",
  "src/routes/account-identity.routes.js:79": "Switch the active company - session scoped.",
  "src/routes/account-identity.routes.js:87": "Request the e-mail verification - session scoped.",
  "src/routes/account-identity.routes.js:107": "Idle timeout of the signed-in user - session scoped.",
  "src/routes/two-factor.routes.js:61": "The 2FA step of the sign in.",
  "src/routes/plans.routes.js:33": "Subscription management link Ã¢â‚¬â€ requires a session, not a staff scope.",
  "src/routes/plans.routes.js:69": "Paystack payment link Ã¢â‚¬â€ requires a session, not a staff scope.",
  "src/routes/delivery.routes.js:75": "Aggregator webhook Ã¢â‚¬â€ signature authenticated.",
  "src/routes/delivery.routes.js:86": "Public delivery order Ã¢â‚¬â€ storefront channel.",
  "src/routes/guest.routes.js:80": "Guest session.",
  "src/routes/guest.routes.js:82": "Guest cart.",
  "src/routes/guest.routes.js:83": "Guest cart quote.",
  "src/routes/guest.routes.js:92": "Table PIN verification.",
  "src/routes/guest.routes.js:102": "Guest order edit.",
  "src/routes/guest.routes.js:103": "Guest order cancel.",
  "src/routes/guest.routes.js:106": "Call waiter.",
  "src/routes/guest.routes.js:109": "Guest hold.",
  "src/routes/guest.routes.js:111": "Restore a held order.",
  "src/routes/guest.routes.js:114": "Guest checkout.",
  "src/routes/guest.routes.js:116": "Confirm a guest checkout.",
  "src/routes/guest.routes.js:119": "Payment provider webhook.",
  "src/routes/guest.routes.js:120": "Payment provider webhook.",
  "src/routes/loyalty.routes.js:235": "Public loyalty enrolment.",
  "src/routes/payments.routes.js:391": "Provider webhook.",
  "src/routes/print-jobs.routes.js:45": "LAN print agent heartbeat.",
  "src/routes/print-jobs.routes.js:46": "LAN print agent completion.",
  "src/routes/qrmenu.routes.js:99": "QR guest session.",
  "src/routes/qrmenu.routes.js:111": "QR cart quote.",
  "src/routes/qrmenu.routes.js:121": "QR place order.",
  "src/routes/qrmenu.routes.js:139": "QR feedback.",
  "src/routes/reservations-v2.routes.js:63": "Public booking.",
  "src/routes/reservations-v2.routes.js:81": "Cancel a public booking.",
  "src/routes/staff-invites.routes.js:25": "Accept a staff invite.",
  "src/routes/waitlist.routes.js:49": "Public waitlist join.",
  "src/routes/announcements.routes.js:34": "Platform announcement creation — isSuperAdmin guarded.",
  "src/routes/announcements.routes.js:61": "Platform announcement publish — isSuperAdmin guarded.",
  "src/routes/announcements.routes.js:73": "Platform announcement delete — isSuperAdmin guarded.",
};

/** Load every route in the routes directory. */
function loadRoutes() {
  const out = [];
  for (const file of walkFiles(ROUTES_DIR)) {
    const key = rel(file);
    const source = fs.readFileSync(file, "utf8");
    for (const route of parseRoutes(source)) {
      out.push({ ...route, file: key, key: `${key}:${route.line}` });
    }
  }
  return out;
}

const ALL_ROUTES = loadRoutes();
const SOURCE_CACHE = new Map();
function sourceOf(file) {
  if (!SOURCE_CACHE.has(file)) {
    SOURCE_CACHE.set(file, fs.readFileSync(path.join(ROUTES_DIR, path.basename(file)), "utf8"));
  }
  return SOURCE_CACHE.get(file);
}

/** Does the chain contain the named middleware? */
function has(chain, name) {
  return chain.some((c) => new RegExp(`(^|[^.\\w])${name}\\b`).test(c));
}

/**
 * Does the chain contain an `authorize([...])` call Ã¢â‚¬â€ either written inline or
 * held in a local variable (`const manage = authorize([...])`)?
 */
function hasAuthorize(chain, source) {
  const lines = source.split(/\r?\n/);
  for (const item of chain) {
    if (/(^|[^.\w])authorize\s*\(/.test(item)) return true;
    // A guard may appear as a bare middleware identifier (`manage`) or as a
    // directly-invoked wrapper call (`opsAccess([PERMISSIONS.SETTINGS_VIEW])`).
    // Both resolve against a local `const <name> = ...` definition that calls
    // authorize(), so recognise the leading identifier in either form.
    const ident = item.match(/^([A-Za-z_$][\w$]*)\s*(?:\(|$)/);
    if (!ident) continue;
    // `const manage = authorize([...])` or a wrapper such as
    // `const opsAccess = (scopes) => authorize(scopes)(req, res, next)`.
    const re = new RegExp(`(?:const|let|var)\\s+${ident[1]}\\s*=`);
    const index = lines.findIndex((l) => re.test(l));
    if (index === -1) continue;
    const block = lines.slice(index, index + 14).join("\n");
    if (/(^|[^.\w])authorize\s*\(/.test(block)) return true;
  }
  return false;
}

/** Does the chain contain a `validate([...])` call? */
function hasValidate(chain) {
  return chain.some((c) => /(^|[^.\w])validate\s*\(/.test(c));
}

/** Does the file define scopes (i.e. does it call `authorize(`)? */
function fileDefinesScopes(source) {
  return /(^|[^.\w])authorize\s*\(/.test(source);
}

test("the route parser finds the routes", () => {
  assert.ok(ALL_ROUTES.length > 300, `expected many routes, saw ${ALL_ROUTES.length}`);
  const methods = new Set(ALL_ROUTES.map((r) => r.method));
  for (const m of ["GET", "POST", "PUT", "PATCH", "DELETE"]) {
    assert.ok(methods.has(m), `expected the parser to find ${m} routes`);
  }
});

/**
 * The customer surface is a separate identity with its own token, so its
 * authentication guard is `requireCustomer` (which verifies the customer token
 * and its session row) rather than the staff `isAuthenticated`.
 */
const CUSTOMER_GUARD = /\brequireCustomer\b/;

test("every mutating route is behind isLoggedIn and a real authentication guard", () => {
  const violations = [];
  for (const route of ALL_ROUTES) {
    if (!MUTATING.has(route.method)) continue;
    if (PUBLIC_MUTATING_ROUTES[route.key]) continue;

    const authenticated =
      has(route.chain, "isAuthenticated") || route.chain.some((c) => CUSTOMER_GUARD.test(c));

    if (!has(route.chain, "isLoggedIn") || !authenticated) {
      violations.push(`${route.key} ${route.method} ${route.path}`);
    }
  }
  assert.deepEqual(
    violations,
    [],
    `Mutating route without isLoggedIn/authentication guard:\n${violations.join("\n")}`
  );
});

test("every mutating route in a scope-aware file is behind authorize([...])", () => {
  const violations = [];
  for (const route of ALL_ROUTES) {
    if (!MUTATING.has(route.method)) continue;
    const source = sourceOf(route.file);
    if (!fileDefinesScopes(source)) continue;
    if (SCOPE_EXEMPT_ROUTES[route.key]) continue;
    if (!hasAuthorize(route.chain, source)) {
      violations.push(`${route.key} ${route.method} ${route.path}`);
    }
  }
  assert.deepEqual(
    violations,
    [],
    `Route without a scope check:\n${violations.join("\n")}`
  );
});

test("every mutating route validates its input", () => {
  const violations = [];
  for (const route of ALL_ROUTES) {
    if (!MUTATING.has(route.method)) continue;
    if (NO_VALIDATION_ROUTES[route.key]) continue;
    if (LEGACY_UNVALIDATED_FILES.has(route.file)) continue;
    if (!hasValidate(route.chain)) {
      violations.push(`${route.key} ${route.method} ${route.path}`);
    }
  }
  assert.deepEqual(
    violations,
    [],
    `Mutating route without validate([...]):\n${violations.join("\n")}`
  );
});

test("every read route is behind isLoggedIn unless it is public", () => {
  const violations = [];
  for (const route of ALL_ROUTES) {
    if (route.method !== "GET") continue;
    if (PUBLIC_READ_ROUTES[route.key]) continue;
    if (!has(route.chain, "isLoggedIn")) {
      violations.push(`${route.key} GET ${route.path}`);
    }
  }
  assert.deepEqual(
    violations,
    [],
    `Read route without isLoggedIn:\n${violations.join("\n")}`
  );
});

test("the staff management routes require the SETTINGS scope", () => {
  // Regression test for gap B26: `src/routes/user.routes.js` used to have no
  // authorize() at all, so any staff member could create/delete staff and
  // reset staff passwords.
  const file = path.join(ROUTES_DIR, "user.routes.js");
  const source = fs.readFileSync(file, "utf8");
  const routes = parseRoutes(source);

  const mutating = routes.filter((r) => MUTATING.has(r.method));
  assert.ok(mutating.length >= 4, `expected the staff routes, saw ${mutating.length}`);

  for (const route of mutating) {
    assert.ok(
      hasAuthorize(route.chain, source),
      `src/routes/user.routes.js: staff mutation "${route.path}" has no authorize() check`
    );
    assert.ok(
      route.chain.some((c) => /PERMISSIONS\.STAFF_|SCOPES\.SETTINGS/.test(c)),
      `src/routes/user.routes.js: staff mutation "${route.path}" does not require PERMISSIONS.STAFF_*`
    );
  }
});

test("the exception lists have no stale entries", () => {
  const known = new Set(ALL_ROUTES.map((r) => r.key));
  const lists = {
    PUBLIC_MUTATING_ROUTES,
    NO_VALIDATION_ROUTES,
    SCOPE_EXEMPT_ROUTES,
    PUBLIC_READ_ROUTES,
  };
  const stale = [];
  for (const [name, list] of Object.entries(lists)) {
    for (const key of Object.keys(list)) {
      if (!known.has(key)) stale.push(`${name}: ${key}`);
    }
  }
  assert.deepEqual(stale, [], `Stale route exceptions:\n${stale.join("\n")}`);
});

