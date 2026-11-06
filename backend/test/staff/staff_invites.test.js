/**
 * Staff invitation flow (4.22).
 *
 * An owner invites a staff member by email; the invite carries a single-use
 * token, the legacy role, optionally an RBAC role and scopes, and expires.
 * Accepting the invite creates the user account with the assigned role and
 * scopes in one transaction.
 *
 * The DB pool is stubbed with an in-memory store, so no MySQL is needed.
 */

process.env.DATABASE_URL =
  process.env.DATABASE_URL || "mysql://root:root@127.0.0.1:3306/restropro_test";

const test = require("node:test");
const assert = require("node:assert/strict");

const pool = require("../../src/db/pool");
const invites = require("../../src/services/staff_invite.service");

/* -------------------------------------------------------------------------- */
/* Stubbed pool                                                               */
/* -------------------------------------------------------------------------- */

function installStub() {
  const state = { invites: [], users: [], userRoles: [], nextId: 1 };

  const run = async (sql, params = []) => {
    /* writes */
    if (sql.startsWith("INSERT INTO staff_invites")) {
      const row = {
        id: state.nextId++,
        tenant_id: params[0],
        token: params[1],
        email: params[2],
        name: params[3],
        role: params[4],
        role_id: params[5],
        scopes: params[6],
        permission_codes: params[7],
        status: "pending",
        expires_at: params[8],
        accepted_at: null,
        invited_by: params[9],
      };
      state.invites.push(row);
      return { insertId: row.id };
    }
    if (sql.startsWith("INSERT INTO users")) {
      const user = {
        username: params[0],
        password: params[1],
        name: params[2],
        role: params[3],
        phone: params[4],
        email: params[5],
        scope: params[6],
        designation: params[7],
        tenant_id: params[8],
      };
      state.users.push(user);
      return { insertId: state.nextId++ };
    }
    if (sql.startsWith("INSERT INTO user_roles")) {
      state.userRoles.push({
        username: params[0],
        role_id: params[1],
        tenant_id: params[2],
      });
      return { insertId: state.nextId++ };
    }
    if (sql.startsWith("UPDATE staff_invites SET status = 'accepted'")) {
      const row = state.invites.find((i) => i.id === params[0]);
      if (row) {
        row.status = "accepted";
        row.accepted_at = new Date();
      }
      return { affectedRows: 1 };
    }
    if (sql.startsWith("UPDATE staff_invites SET status = 'expired'") && sql.includes("expires_at < NOW()")) {
      let expired = 0;
      for (const invite of state.invites) {
        if (
          invite.tenant_id === params[0] &&
          invite.status === "pending" &&
          new Date(invite.expires_at).getTime() < Date.now()
        ) {
          invite.status = "expired";
          expired += 1;
        }
      }
      return { affectedRows: expired };
    }
    if (sql.startsWith("UPDATE staff_invites SET status = 'expired'")) {
      const row = state.invites.find((i) => i.id === params[0]);
      if (row && row.status === "pending") row.status = "expired";
      return { affectedRows: 1 };
    }
    if (sql.startsWith("UPDATE staff_invites SET status = 'revoked'")) {
      const row = state.invites.find((i) => i.id === params[0] && i.tenant_id === params[1]);
      if (row) row.status = "revoked";
      return { affectedRows: 1 };
    }

    /* reads */
    if (sql.includes("FROM staff_invites") && sql.includes("WHERE token = ?")) {
      const row = state.invites.find((i) => i.token === params[0]);
      return row ? [row] : [];
    }
    if (sql.includes("FROM staff_invites") && sql.includes("WHERE id = ? AND tenant_id = ?")) {
      const row = state.invites.find(
        (i) => i.id === Number(params[0]) && i.tenant_id === params[1]
      );
      return row ? [row] : [];
    }
    if (sql.includes("FROM staff_invites") && sql.includes("SELECT id, status")) {
      const row = state.invites.find(
        (i) => i.id === Number(params[0]) && i.tenant_id === params[1]
      );
      return row ? [row] : [];
    }
    if (sql.includes("SELECT username FROM users")) {
      const row = state.users.find(
        (u) => u.username === params[0] && (params.length < 2 || u.tenant_id === params[1])
      );
      return row ? [row] : [];
    }
    if (sql.includes("SELECT id FROM roles WHERE id = ? AND tenant_id = ?")) {
      const role = state.roles ? state.roles.find((r) => r.id === Number(params[0])) : null;
      return role ? [role] : [];
    }
    if (sql.includes("SELECT slug FROM roles WHERE id = ?")) {
      const role = state.roles ? state.roles.find((r) => r.id === Number(params[0])) : null;
      return role ? [{ slug: role.slug }] : [];
    }
    return [];
  };

  pool.setPool({
    query: async (sql, params) => run(sql, params),
    withTransaction: async (fn) =>
      fn({ query: async (sql, params) => [await run(sql, params)] }),
  });

  return state;
}

function addRole(state, { id, slug }) {
  state.roles = state.roles || [];
  state.roles.push({ id, slug });
  return id;
}

/* -------------------------------------------------------------------------- */
/* Creating an invite                                                         */
/* -------------------------------------------------------------------------- */

test("an invite carries a 32 character single-use token and the invited role", async () => {
  const state = installStub();
  try {
    const before = Date.now();
    const invite = await invites.createInvite(1, {
      email: "Waiter@Cafe.IN ",
      name: "Priya",
      role: "admin",
      scopes: ["orders.view", "orders.edit", "orders.view"],
    });

    assert.equal(invite.email, "waiter@cafe.in", "the email is normalised");
    assert.equal(invite.role, "admin");
    assert.equal(invite.status, "pending");
    assert.match(invite.token, /^[A-Za-z0-9_-]{32}$/);
    assert.equal(invite.scopes.join(","), "orders.view,orders.edit", "scopes are de-duplicated");

    const hours = (new Date(invite.expires_at).getTime() - before) / 3600000;
    assert.ok(hours > 71 && hours <= 73, `the default expiry is ~72h (got ${hours})`);
  } finally {
    pool.setPool(null);
  }
});

test("an unknown role falls back to 'user'", async () => {
  const state = installStub();
  try {
    const invite = await invites.createInvite(1, { email: "x@y.in", role: "superboss" });
    assert.equal(invite.role, "user");
  } finally {
    pool.setPool(null);
  }
});

test("an invite without an email is rejected", async () => {
  const state = installStub();
  try {
    await assert.rejects(
      () => invites.createInvite(1, {}),
      (error) => error.status === 400 && error.code === "INVITE_EMAIL_REQUIRED"
    );
  } finally {
    pool.setPool(null);
  }
});

/* -------------------------------------------------------------------------- */
/* Accepting an invite                                                        */
/* -------------------------------------------------------------------------- */

test("accepting an invite creates the account with the assigned role and scopes", async () => {
  const state = installStub();
  try {
    const roleId = addRole(state, { id: 5, slug: "manager" });
    const invite = await invites.createInvite(1, {
      email: "priya@cafe.in",
      role: "admin",
      roleId,
      scopes: ["orders.view"],
    });

    const accepted = await invites.acceptInvite(invite.token, {
      username: "Priya",
      password: "secret123",
      name: "Priya Nair",
    });

    assert.equal(accepted.username, "priya", "the username is normalised");
    assert.equal(accepted.role, "admin");
    assert.equal(accepted.tenant_id, 1);

    const user = state.users.find((u) => u.username === "priya");
    assert.ok(user, "the user account exists");
    assert.equal(user.role, "admin");
    assert.equal(user.scope, "orders.view");
    assert.notEqual(user.password, "secret123", "the password is stored hashed");
    assert.ok(state.userRoles.some((r) => r.username === "priya" && r.role_id === 5));
  } finally {
    pool.setPool(null);
  }
});

test("an invite token can be accepted only once", async () => {
  const state = installStub();
  try {
    const invite = await invites.createInvite(1, { email: "a@b.in" });
    await invites.acceptInvite(invite.token, { username: "first", password: "secret123" });

    await assert.rejects(
      () => invites.acceptInvite(invite.token, { username: "second", password: "secret123" }),
      (error) => error.status === 409 && error.code === "INVITE_ALREADY_ACCEPTED"
    );
    assert.equal(state.users.filter((u) => u.tenant_id === 1).length, 1);
  } finally {
    pool.setPool(null);
  }
});

test("an expired invite is rejected and marked expired", async () => {
  const state = installStub();
  try {
    state.invites.push({
      id: state.nextId++,
      tenant_id: 1,
      token: "expired-token-expired-token-1234",
      email: "old@cafe.in",
      role: "user",
      role_id: null,
      scopes: null,
      permission_codes: null,
      status: "pending",
      expires_at: new Date(Date.now() - 3600_000),
      accepted_at: null,
    });

    await assert.rejects(
      () => invites.acceptInvite("expired-token-expired-token-1234", {
        username: "late",
        password: "secret123",
      }),
      (error) => error.status === 400 && error.code === "INVITE_EXPIRED"
    );
    assert.equal(
      state.invites.find((i) => i.token === "expired-token-expired-token-1234").status,
      "expired"
    );
  } finally {
    pool.setPool(null);
  }
});

test("a revoked invite is rejected", async () => {
  const state = installStub();
  try {
    const invite = await invites.createInvite(1, { email: "a@b.in" });
    await invites.revokeInvite(1, invite.id, { username: "owner" });

    await assert.rejects(
      () => invites.acceptInvite(invite.token, { username: "revoked", password: "secret123" }),
      (error) => error.status === 400 && error.code === "INVITE_REVOKED"
    );
  } finally {
    pool.setPool(null);
  }
});

test("an invite cannot create an account with a taken username or a short password", async () => {
  const state = installStub();
  try {
    const invite = await invites.createInvite(1, { email: "a@b.in" });
    state.users.push({ username: "taken", tenant_id: 1 });

    await assert.rejects(
      () => invites.acceptInvite(invite.token, { username: "taken", password: "secret123" }),
      (error) => error.status === 409 && error.code === "USERNAME_TAKEN"
    );
    await assert.rejects(
      () => invites.acceptInvite(invite.token, { username: "fresh", password: "123" }),
      (error) => error.status === 400 && error.code === "PASSWORD_TOO_SHORT"
    );
    assert.equal(state.users.filter((u) => u.username === "fresh").length, 0);
  } finally {
    pool.setPool(null);
  }
});

test("a username used by another tenant does not block the invite", async () => {
  const state = installStub();
  try {
    const invite = await invites.createInvite(1, { email: "a@b.in" });
    // The same handle already exists, but in tenant 2: per-tenant uniqueness.
    state.users.push({ username: "shared", tenant_id: 2 });

    const accepted = await invites.acceptInvite(invite.token, {
      username: "shared",
      password: "secret123",
    });

    assert.equal(accepted.tenant_id, 1);
    assert.equal(state.users.filter((u) => u.username === "shared").length, 2);
    assert.equal(state.users.filter((u) => u.username === "shared" && u.tenant_id === 1).length, 1);
  } finally {
    pool.setPool(null);
  }
});

test("an unknown token is not found", async () => {
  const state = installStub();
  try {
    await assert.rejects(
      () => invites.acceptInvite("no-such-token", { username: "x", password: "secret123" }),
      (error) => error.status === 404 && error.code === "INVITE_NOT_FOUND"
    );
  } finally {
    pool.setPool(null);
  }
});

/* -------------------------------------------------------------------------- */
/* Pure helpers                                                               */
/* -------------------------------------------------------------------------- */

test("isInviteUsable enforces the status and the expiry", () => {
  const now = Date.now();
  assert.equal(invites.isInviteUsable({ status: "pending", expires_at: null }, now), true);
  assert.equal(
    invites.isInviteUsable({ status: "pending", expires_at: new Date(now + 1000) }, now),
    true
  );
  assert.equal(
    invites.isInviteUsable({ status: "pending", expires_at: new Date(now - 1000) }, now),
    false,
    "an expired invite is not usable"
  );
  assert.equal(
    invites.isInviteUsable({ status: "accepted", expires_at: new Date(now + 1000) }, now),
    false,
    "an accepted invite is not usable"
  );
  assert.equal(invites.isInviteUsable(null, now), false);
});

test("normalizeScopes and normalizePermissionCodes de-duplicate and trim", () => {
  assert.equal(invites.normalizeScopes(" a , b ,, a "), "a,b");
  assert.equal(invites.normalizeScopes(["orders.view", "orders.edit"]), "orders.view,orders.edit");
  assert.equal(invites.normalizeScopes(null), "");
  assert.deepEqual(invites.normalizePermissionCodes("pos.refund, pos.refund"), ["pos.refund"]);
  assert.deepEqual(invites.normalizePermissionCodes([]), []);
});
