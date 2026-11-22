/**
 * RBAC v2 — roles and permissions (HTTP layer).
 *
 * Covers the permission catalogue, the roles of a tenant, the permissions
 * attached to a role, the roles held by a staff member and the individual
 * permissions granted directly to a staff member.
 */

const { AppError, asyncHandler } = require("../utils/errors");
const roleService = require("../services/role.service");
const permissionService = require("../services/permission.service");
const { withIdempotency } = require("../services/idempotency.service");
const audit = require("../services/audit.service");

/**
 * @param {import('express').Request} req
 */
function idempotencyKey(req) {
  return (
    req.get("Idempotency-Key") ||
    req.body?.client_request_id ||
    req.query?.client_request_id ||
    ""
  );
}

/**
 * @param {Function} fn
 */
function handle(fn) {
  return asyncHandler(async (req, res, next) => {
    try {
      await fn(req, res, next);
    } catch (error) {
      if (error && error.status) throw error;
      if (error.status) throw error;
      console.error("[roles]", error);
      throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
    }
  });
}

/* -------------------------------------------------------------------------- */
/* Permission catalogue                                                        */
/* -------------------------------------------------------------------------- */

/**
 * GET /api/v1/roles/permissions
 */
exports.listPermissions = handle(async (req, res) => {
  const module = req.query.module ? String(req.query.module) : undefined;
  const permissions = await permissionService.listPermissions({ module });
  return res.status(200).json({
    success: true,
    data: {
      permissions,
      modules: permissionService.PERMISSION_MODULES,
      catalogue_size: permissionService.PERMISSION_CATALOGUE.length,
    },
  });
});

/**
 * GET /api/v1/roles/permissions/:module
 */
exports.listPermissionsByModule = handle(async (req, res) => {
  const module = String(req.params.module);
  const permissions = await permissionService.listPermissions({ module });
  return res.status(200).json({ success: true, data: permissions });
});

/* -------------------------------------------------------------------------- */
/* Roles                                                                       */
/* -------------------------------------------------------------------------- */

/**
 * GET /api/v1/roles
 */
exports.listRoles = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  await roleService.ensureTenantRoles(tenantId);
  const roles = await roleService.listRoles(tenantId);
  return res.status(200).json({ success: true, data: roles });
});

/**
 * GET /api/v1/roles/defaults
 */
exports.listDefaultRoles = handle(async (req, res) => {
  return res.status(200).json({
    success: true,
    data: roleService.DEFAULT_ROLES.map((role) => ({
      slug: role.slug,
      name: role.name,
      level: role.level,
      description: role.description,
      permission_codes: roleService.expandPermissionSelectors(role.permissionSelectors),
    })),
  });
});

/**
 * GET /api/v1/roles/:id
 */
exports.getRole = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const role = await roleService.getRole(tenantId, req.params.id);
  return res.status(200).json({ success: true, data: role });
});

/**
 * POST /api/v1/roles
 */
exports.createRole = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const payload = { ...req.body };
  delete payload.tenant_id;

  const result = await withIdempotency(tenantId, "role.create", idempotencyKey(req), async () => {
    const role = await roleService.createRole(tenantId, payload);

    await audit.record(
      {
        action: audit.ACTIONS.CREATE,
        entity: "role",
        entity_id: role.id,
        summary: `Role "${role.name}" created`,
        after: { name: role.name, slug: role.slug, permissions: role.permission_codes },
      },
      audit.contextFromRequest(req)
    );

    return { statusCode: 201, body: { success: true, data: role } };
  });

  return res.status(result.statusCode).json({ ...result.body, replayed: result.replayed });
});

/**
 * PUT /api/v1/roles/:id
 */
exports.updateRole = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const role = await roleService.updateRole(tenantId, req.params.id, req.body || {});

  await audit.record(
    {
      action: audit.ACTIONS.UPDATE,
      entity: "role",
      entity_id: role.id,
      summary: `Role "${role.name}" updated`,
      after: { name: role.name, description: role.description, level: role.level },
    },
    audit.contextFromRequest(req)
  );

  return res.status(200).json({ success: true, data: role });
});

/**
 * DELETE /api/v1/roles/:id
 */
exports.deleteRole = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const outcome = await roleService.deleteRole(tenantId, req.params.id);

  await audit.record(
    {
      action: audit.ACTIONS.DELETE,
      entity: "role",
      entity_id: outcome.id,
      summary: "Role deleted",
      after: outcome,
    },
    audit.contextFromRequest(req)
  );

  return res.status(200).json({ success: true, data: outcome });
});

/**
 * PUT /api/v1/roles/:id/permissions
 */
exports.setRolePermissions = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const codes = Array.isArray(req.body?.permissionCodes) ? req.body.permissionCodes : [];

  const result = await withIdempotency(
    tenantId,
    "role.set_permissions",
    idempotencyKey(req),
    async () => {
      const role = await roleService.setRolePermissions(tenantId, req.params.id, codes);

      await audit.record(
        {
          action: audit.ACTIONS.UPDATE,
          entity: "role",
          entity_id: role.id,
          summary: `Permissions of role "${role.name}" replaced`,
          after: { permission_codes: role.permission_codes },
        },
        audit.contextFromRequest(req)
      );

      return { statusCode: 200, body: { success: true, data: role } };
    }
  );

  return res.status(result.statusCode).json({ ...result.body, replayed: result.replayed });
});

/**
 * POST /api/v1/roles/seed-defaults
 */
exports.seedDefaultRoles = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const outcome = await roleService.seedDefaultRoles(tenantId);

  await audit.record(
    {
      action: audit.ACTIONS.CREATE,
      entity: "role",
      entity_id: null,
      summary: "Default system roles seeded",
      after: outcome,
    },
    audit.contextFromRequest(req)
  );

  return res.status(200).json({ success: true, data: outcome });
});

/* -------------------------------------------------------------------------- */
/* Role assignment                                                             */
/* -------------------------------------------------------------------------- */

/**
 * GET /api/v1/roles/users
 */
exports.listUsers = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const users = await roleService.listTenantUsers(tenantId);
  return res.status(200).json({ success: true, data: users });
});

/**
 * GET /api/v1/roles/users/:username
 */
exports.getUserRoles = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const username = req.params.username;

  const roles = await roleService.listUserRoles(tenantId, username);
  const directPermissions = await permissionService.listUserPermissions(tenantId, username);
  const effective = await permissionService.getEffectivePermissions(username, tenantId);

  return res.status(200).json({
    success: true,
    data: {
      username,
      roles,
      direct_permissions: directPermissions.map((p) => p.code),
      effective_permissions: effective,
    },
  });
});

/**
 * POST /api/v1/roles/users/:username
 */
exports.assignRole = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const username = req.params.username;
  const roleId = req.body?.role_id;

  const result = await withIdempotency(
    tenantId,
    "role.assign",
    idempotencyKey(req),
    async () => {
      // Pass the authenticated username as verified caller context. The service
      // guard resolves the caller's real roles from this tenant's DB and derives
      // owner/level from them, so privileged roles stay Owner-only (fail-closed).
      const outcome = await roleService.assignRoleToUser(tenantId, username, roleId, {
        callerUsername: req.user.username,
      });

      await audit.record(
        {
          action: audit.ACTIONS.UPDATE,
          entity: "user",
          entity_id: username,
          summary: `Role "${outcome.role}" assigned to ${username}`,
          after: outcome,
        },
        audit.contextFromRequest(req)
      );

      return { statusCode: 200, body: { success: true, data: outcome } };
    }
  );

  return res.status(result.statusCode).json({ ...result.body, replayed: result.replayed });
});

/**
 * DELETE /api/v1/roles/users/:username/:roleId
 */
exports.removeRole = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const outcome = await roleService.removeRoleFromUser(
    tenantId,
    req.params.username,
    req.params.roleId
  );

  await audit.record(
    {
      action: audit.ACTIONS.UPDATE,
      entity: "user",
      entity_id: req.params.username,
      summary: `Role removed from ${req.params.username}`,
      after: outcome,
    },
    audit.contextFromRequest(req)
  );

  return res.status(200).json({ success: true, data: outcome });
});

/**
 * PUT /api/v1/roles/users/:username/permissions
 */
exports.setUserPermissions = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const username = req.params.username;
  const grant = Array.isArray(req.body?.grant) ? req.body.grant : [];
  const revoke = Array.isArray(req.body?.revoke) ? req.body.revoke : [];

  const result = await withIdempotency(
    tenantId,
    "role.set_user_permissions",
    idempotencyKey(req),
    async () => {
      if (revoke.length) {
        await permissionService.revokeUserPermissions(tenantId, username, revoke);
      }
      if (grant.length) {
        await permissionService.grantUserPermissions(tenantId, username, grant);
      }

      const effective = await permissionService.getEffectivePermissions(username, tenantId);

      await audit.record(
        {
          action: audit.ACTIONS.UPDATE,
          entity: "user",
          entity_id: username,
          summary: `Direct permissions of ${username} updated`,
          after: { granted: grant, revoked: revoke },
        },
        audit.contextFromRequest(req)
      );

      return {
        statusCode: 200,
        body: { success: true, data: { username, effective_permissions: effective } },
      };
    }
  );

  return res.status(result.statusCode).json({ ...result.body, replayed: result.replayed });
});
