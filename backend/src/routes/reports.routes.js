const { Router } = require("express");

const { isLoggedIn, isAuthenticated,
    authorize,
    isSubscriptionActive,
  } = require("../middlewares/auth.middleware");
  const { PERMISSIONS } = require("../config/permissions.config");
const { getReports, getReportById } = require("../controllers/reports.controller");

const router = Router();

router.get("/", isLoggedIn, isAuthenticated, isSubscriptionActive, authorize([PERMISSIONS.REPORTS_VIEW]), getReports);
router.get("/:reportId", isLoggedIn, isAuthenticated, isSubscriptionActive, authorize([PERMISSIONS.REPORTS_VIEW]), getReportById);

module.exports = router;
