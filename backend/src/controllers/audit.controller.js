/**
 * Audit trail — HTTP layer.
 */

const { AppError, asyncHandler } = require("../utils/errors");
const auditQueryService = require("../services/audit_query.service");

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
      console.error("[audit]", error);
      throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
    }
  });
}

/**
 * GET /api/v1/audit
 * Filters: action, entity, entityId, username, role, from, to, search.
 * Pagination: page, perPage.
 */
exports.listAuditLogs = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;

  const result = await auditQueryService.queryAuditLogs(tenantId, {
    action: req.query.action,
    entity: req.query.entity,
    entityId: req.query.entityId,
    username: req.query.username,
    role: req.query.role,
    from: req.query.from,
    to: req.query.to,
    search: req.query.search,
    sort: req.query.sort,
    order: req.query.order,
    page: req.query.page,
    perPage: req.query.perPage,
  });

  return res.status(200).json({
    success: true,
    data: result.rows,
    pagination: result.pagination,
  });
});

/**
 * GET /api/v1/audit/filters
 * The distinct actions / entities / usernames available for filtering.
 */
exports.listAuditFilters = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const [actions, entities, usernames] = await Promise.all([
    auditQueryService.distinctAuditActions(tenantId),
    auditQueryService.distinctAuditEntities(tenantId),
    auditQueryService.distinctAuditUsernames(tenantId),
  ]);

  return res.status(200).json({ success: true, data: { actions, entities, usernames } });
});

/**
 * GET /api/v1/audit/:id
 */
exports.getAuditLog = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const row = await auditQueryService.getAuditLog(tenantId, req.params.id);
  if (!row) throw AppError.notFound("AUDIT_ENTRY_NOT_FOUND", "Audit entry not found");
  return res.status(200).json({ success: true, data: row });
});
