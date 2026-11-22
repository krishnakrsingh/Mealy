const { CONFIG } = require("../config");
const { ROLES } = require("../config/user.config");
const { PERMISSIONS, PERMISSION_CATALOGUE } = require("../config/permissions.config");
const { getAllUsersDB, doUserExistDB, addUserDB, deleteUserDB, deleteUserRefreshTokensDB, updateUserDB, updateUserPasswordDB } = require("../services/user.service");
const { getUserDB } = require("../services/auth.service");
const roleService = require("../services/role.service");
const permissionService = require("../services/permission.service");
const bcrypt = require("bcryptjs");
const audit = require("../services/audit.service");
const { updateTokenVersion } = require("../services/plans.service");

/**
 * RBAC-03: Authorize an explicit relational role assignment coming from the
 * user create/update endpoints. Those endpoints are only gated by
 * staff.create / staff.update, so without this guard a low-privileged caller
 * could grant a privileged role (e.g. Owner) to an account they control.
 *
 * Fail-closed: an unknown caller (no resolvable roles) cannot assign any role.
 *
 * @param {number} tenantId
 * @param {number} roleId
 * @param {Array<{slug: string, level: number, is_system: number}>} callerRoles
 * @returns {{allowed: boolean, code?: string}}
 */
async function authorizeRoleAssignment(tenantId, roleId, callerRoles) {
    const targetRole = await roleService.getRole(tenantId, roleId);

    const callerIsOwner = callerRoles.some(
        (r) => r.slug === "owner" || (r.is_system && Number(r.level) >= 100)
    );
    // Owners already hold every privilege, so they may assign any role.
    if (callerIsOwner) return { allowed: true };

    // System roles (including Owner) may only be granted by an Owner.
    const isSystemRole = Boolean(targetRole.is_system) || targetRole.slug === "owner";
    if (isSystemRole) return { allowed: false, code: "SYSTEM_ROLE_REQUIRES_OWNER" };

    // A caller may never grant a role at or above their own level.
    const callerLevel = callerRoles.reduce((max, r) => Math.max(max, Number(r.level) || 0), 0);
    const targetLevel = Number(targetRole.level) || 0;
    if (callerLevel <= targetLevel) return { allowed: false, code: "ROLE_LEVEL_VIOLATION" };

    return { allowed: true };
}

/**
 * Build verified caller context for the service-layer role-assignment guard.
 *
 * `callerRoles` MUST come from roleService.listUserRoles(tenantId,
 * req.user.username) — a DB lookup keyed on the authenticated username — never
 * from client-supplied claims. The service guard re-checks these values and
 * still refuses privileged/system roles to any non-Owner (fail-closed).
 *
 * @param {string} username
 * @param {Array<{slug: string, level: number, is_system: number}>} callerRoles
 */
function assignmentCallerContext(username, callerRoles) {
    return {
        callerUsername: username,
        isOwner: callerRoles.some(
            (r) => r.slug === "owner" || (Number(r.is_system) && Number(r.level) >= 100)
        ),
        callerLevel: callerRoles.reduce(
            (max, r) => Math.max(max, Number(r.level) || 0),
            0
        ),
    };
}

exports.getAllUsers = async (req, res) => {
    try {
        const tenantId = req.user.tenant_id;
        const result = await getAllUsersDB(tenantId);

        if(result?.length == 0) {
            return res.status(404).json({
                success: false,
                message: req.__("no_users_found") // Translate message
            });
        }

        return res.status(200).json(result);
    } catch (error) {
      if (error && error.status) throw error;
        console.error(error);
        return res.status(500).json({
            success: false,
            message: req.__("something_went_wrong_try_later") // Translate message
        });
    }
}

exports.getAllScopes = async (req, res) => {
    try {
        const permissions = PERMISSION_CATALOGUE.map(p => p.code);
        return res.status(200).json(permissions);
    } catch (error) {
      if (error && error.status) throw error;
        console.error(error);
        return res.status(500).json({
            success: false,
            message: req.__("something_went_wrong_try_later") // Translate message
        });
    }
}

exports.addUser = async (req, res) => {
    try {
        const tenantId = req.user.tenant_id;

        const username = req.body.username;
        const password = req.body.password;
        const name = req.body.name;
        // const role = req.body.role;
        const role = ROLES.USER;
        const designation = req.body.designation;
        const phone = req.body.phone;
        const email = req.body.email;
        const roleId = req.body.role_id;
        const userScopes = Array.isArray(req.body.userScopes) ? req.body.userScopes : [];

        let requestedRoleId = null;
        if (roleId !== undefined && roleId !== null && roleId !== "") {
            requestedRoleId = Number(roleId);
            if (!Number.isInteger(requestedRoleId) || requestedRoleId < 1) {
                return res.status(400).json({
                    success: false,
                    message: req.__("invalid_request") // Translate message
                });
            }
        }

        if(!(username && password && name && role)) {
            return res.status(400).json({
                success: false,
                message: req.__("please_provide_required_details") // Translate message
            });
        }

        if(!Object.values(ROLES).includes(role)) {
            console.error("User provided invalid role!");
            return res.status(400).json({
                success: false,
                message: req.__("invalid_request") // Translate message
            });
        }

        // 1. find if user exist (scoped to this tenant)
        const userExist = await doUserExistDB(username, tenantId);
        if(userExist) {
            return res.status(400).json({
                success: false,
                message: req.__("user_already_exist_try_different_username") // Translate message
            });
        }

        // 2. Load the caller's verified roles (DB lookup keyed on the authenticated
        // username) and authorize any explicitly requested relational role BEFORE
        // creating the account, so a rejected assignment cannot leave a half-created user.
        const callerRoles = await roleService.listUserRoles(tenantId, req.user.username);
        const callerContext = assignmentCallerContext(req.user.username, callerRoles);

        if (requestedRoleId) {
            const decision = await authorizeRoleAssignment(tenantId, requestedRoleId, callerRoles);
            if (!decision.allowed) {
                return res.status(403).json({
                    success: false,
                    code: decision.code,
                    message: req.__("operation_not_allowed") // Translate message
                });
            }
        }

        // 3. generate encrypted password
        const encryptedPassword = await bcrypt.hash(password, CONFIG.PASSWORD_SALT);

        // 4. create user record (pure relational user)
        await addUserDB(tenantId, username, encryptedPassword, name, role, null, designation, phone, email);

        // 5. Assign relational role in user_roles
        if (requestedRoleId) {
            await roleService.assignRoleToUser(tenantId, username, requestedRoleId, callerContext);
        } else {
            const roles = await roleService.listRoles(tenantId);
            // listRoles() sorts by level DESC — never fall back to roles[0],
            // which would be the most privileged role. Prefer cashier, else
            // the lowest-level role available.
            const defaultRole = roles.find(r => r.slug === "cashier")
                || roles.reduce((low, r) => (!low || Number(r.level) < Number(low.level) ? r : low), null);
            if (defaultRole) {
                await roleService.assignRoleToUser(tenantId, username, defaultRole.id, callerContext);
            }
        }

        await audit.record(
            {
                action: audit.ACTIONS.CREATE,
                entity: "user",
                entity_id: username,
                summary: `User ${username} created`,
                after: { role_id: requestedRoleId || null, roles: userScopes },
            },
            audit.contextFromRequest(req)
        );

        return res.status(200).json({
            success: true,
            message: req.__("user_added_successfully") // Translate message
        });

    } catch (error) {
      if (error && error.status) throw error;
        console.error(error);
        return res.status(500).json({
            success: false,
            message: req.__("something_went_wrong_try_later") // Translate message
        });
    }
};


exports.deleteUser = async (req, res) => {
    try {
        const tenantId = req.user.tenant_id;
        const username = req.params.id;

        const user = req.user;

        if(user.username == username) {
            return res.status(400).json({
                success: false,
                message: req.__("operation_not_allowed") // Translate message
            });
        }

        const targetUser = await getUserDB(username, tenantId);
        if (targetUser && targetUser.role === ROLES.ADMIN && req.user.role !== ROLES.ADMIN) {
            return res.status(403).json({
                success: false,
                code: "PRIVILEGE_VIOLATION",
                message: req.__("operation_not_allowed"),
            });
        }

        await deleteUserDB(username, tenantId);
        permissionService.invalidatePermissionCache(username, tenantId);

        await audit.record(
            {
                action: audit.ACTIONS.DELETE,
                entity: "user",
                entity_id: username,
                summary: `User ${username} deleted`,
            },
            audit.contextFromRequest(req)
        );

        return res.status(200).json({
            success: true,
            message: req.__("user_deleted_successfully") // Translate message
        });

    } catch (error) {
      if (error && error.status) throw error;
        console.error(error);
        return res.status(500).json({
            success: false,
            message: req.__("something_went_wrong_try_later") // Translate message
        });
    }
};


exports.updateUser = async (req, res) => {
    try {
        const tenantId = req.user.tenant_id;
        const username = req.params.id;
        const name = req.body.name;
        const designation = req.body.designation;
        const phone = req.body.phone;
        const email = req.body.email;
        const roleId = req.body.role_id;
        const userScopes = Array.isArray(req.body.userScopes) ? req.body.userScopes : [];

        let requestedRoleId = null;
        if (roleId !== undefined && roleId !== null && roleId !== "") {
            requestedRoleId = Number(roleId);
            if (!Number.isInteger(requestedRoleId) || requestedRoleId < 1) {
                return res.status(400).json({
                    success: false,
                    message: req.__("invalid_request") // Translate message
                });
            }
        }

        if(!(username && name)) {
            return res.status(400).json({
                success: false,
                message: req.__("please_provide_required_details") // Translate message
            });
        }

        if(username == req.user.username) {
            return res.status(400).json({
                success: false,
                message: req.__("operation_not_allowed") // Translate message
            });
        }

        const targetUser = await getUserDB(username, tenantId);
        if (targetUser && targetUser.role === ROLES.ADMIN && req.user.role !== ROLES.ADMIN) {
            return res.status(403).json({
                success: false,
                code: "PRIVILEGE_VIOLATION",
                message: req.__("operation_not_allowed"),
            });
        }

        // Authorize an explicit relational role change BEFORE mutating the user.
        // Caller context is derived from verified roles (DB lookup keyed on the
        // authenticated username), never from request input.
        const callerRoles = await roleService.listUserRoles(tenantId, req.user.username);
        const callerContext = assignmentCallerContext(req.user.username, callerRoles);
        if (requestedRoleId) {
            const decision = await authorizeRoleAssignment(tenantId, requestedRoleId, callerRoles);
            if (!decision.allowed) {
                return res.status(403).json({
                    success: false,
                    code: decision.code,
                    message: req.__("operation_not_allowed") // Translate message
                });
            }
        }

        await deleteUserRefreshTokensDB(username, tenantId);
        await updateUserDB(username, name, null, designation, phone, email, tenantId);

        // Update relational role assignment if an authorized roleId was provided
        if (requestedRoleId) {
            await roleService.assignRoleToUser(tenantId, username, requestedRoleId, callerContext);
        }
        permissionService.invalidatePermissionCache(username, tenantId);

        await audit.record(
            {
                action: audit.ACTIONS.UPDATE,
                entity: "user",
                entity_id: username,
                summary: `User ${username} updated`,
                after: { role_id: requestedRoleId || null, name, designation, phone, email },
            },
            audit.contextFromRequest(req)
        );

        return res.status(200).json({
            success: true,
            message: req.__("user_details_updated") // Translate message
        });

    } catch (error) {
      if (error && error.status) throw error;
        console.error(error);
        return res.status(500).json({
            success: false,
            message: req.__("something_went_wrong_try_later") // Translate message
        });
    }
};


exports.updateUserPassword = async (req, res) => {
    try {
        const tenantId = req.user.tenant_id;
        const username = req.params.id;
        const password = req.body.password;

        if(!(username && password)) {
            return res.status(400).json({
                success: false,
                message: req.__("please_provide_required_details") // Translate message
            });
        }

        if(username == req.user.username) {
            return res.status(400).json({
                success: false,
                message: req.__("operation_not_allowed") // Translate message
            });
        }

        const targetUser = await getUserDB(username, tenantId);
        if (targetUser && targetUser.role === ROLES.ADMIN && req.user.role !== ROLES.ADMIN) {
            return res.status(403).json({
                success: false,
                code: "PRIVILEGE_VIOLATION",
                message: req.__("operation_not_allowed"),
            });
        }

        const encryptedPassword = await bcrypt.hash(password, CONFIG.PASSWORD_SALT);

        await deleteUserRefreshTokensDB(username, tenantId);
        await updateUserPasswordDB(username, encryptedPassword, tenantId);

        // The JWT is stateless: deleting refresh tokens alone leaves the target's
        // access token valid until it expires. Bump the tenant token version as
        // an interim revocation measure until staff tokens carry a per-user
        // token_version (isAuthenticated already compares tokenVersion to the
        // tenant's token_version, so stale tokens now fail closed).
        await updateTokenVersion(tenantId);

        await audit.record(
            {
                action: audit.ACTIONS.SECURITY,
                entity: "user",
                entity_id: username,
                summary: "Password reset by administrator; sessions revoked",
            },
            audit.contextFromRequest(req)
        );

        return res.status(200).json({
            success: true,
            message: req.__("user_password_updated") // Translate message
        });

    } catch (error) {
      if (error && error.status) throw error;
        console.error(error);
        return res.status(500).json({
            success: false,
            message: req.__("something_went_wrong_try_later") // Translate message
        });
    }
};
