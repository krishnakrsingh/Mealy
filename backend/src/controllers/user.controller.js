const { CONFIG } = require("../config");
const { ROLES, SCOPES } = require("../config/user.config");
const { getAllUsersDB, doUserExistDB, addUserDB, deleteUserDB, deleteUserRefreshTokensDB, updateUserDB, updateUserPasswordDB } = require("../services/user.service");
const { getUserDB } = require("../services/auth.service");
const roleService = require("../services/role.service");
const bcrypt = require("bcryptjs");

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
        const scopes = Object.values(SCOPES);

        return res.status(200).json(scopes);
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

        // Validate scopes if provided
        const allScopes = Object.values(SCOPES);
        if(userScopes.length > 0 && !userScopes.every(s=>allScopes.includes(s))) {
            console.error("User provided invalid scope!");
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

        // 2. generate encrypted password
        const encryptedPassword = await bcrypt.hash(password, CONFIG.PASSWORD_SALT);

        // 3. create user record
        await addUserDB(tenantId, username, encryptedPassword, name, role, null, designation, phone, email, userScopes.join(","));

        // 4. Assign relational role in user_roles
        if (roleId) {
            await roleService.assignRoleToUser(tenantId, username, Number(roleId));
        } else {
            const roles = await roleService.listRoles(tenantId);
            const defaultRole = roles.find(r => r.slug === "cashier") || roles[0];
            if (defaultRole) {
                await roleService.assignRoleToUser(tenantId, username, defaultRole.id);
            }
        }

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
        roleService.invalidatePermissionCache(username, tenantId);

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

        // Validate scopes if provided
        const allScopes = Object.values(SCOPES);
        if(userScopes.length > 0 && !userScopes.every(s=>allScopes.includes(s))) {
            console.error("User provided invalid scope!");
            return res.status(400).json({
                success: false,
                message: req.__("invalid_request") // Translate message
            });
        }

        await deleteUserRefreshTokensDB(username, tenantId);
        await updateUserDB(username, name, null, designation, phone, email, userScopes.join(","), tenantId);

        // Update relational role assignment if roleId provided
        if (roleId) {
            await roleService.assignRoleToUser(tenantId, username, Number(roleId));
        }
        roleService.invalidatePermissionCache(username, tenantId);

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
