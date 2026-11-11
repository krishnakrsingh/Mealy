const { Router } = require("express");

const {
  isLoggedIn,
  isAuthenticated,
  authorize,
  isSubscriptionActive,
} = require("../middlewares/auth.middleware");
const { PERMISSIONS } = require("../config/permissions.config");
const { getFeedbackInit, getFeedbacks, searchFeedbacks } = require("../controllers/feedback.controller");

const router = Router();

router.get(
  "/",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize([PERMISSIONS.FEEDBACK_VIEW]),
  getFeedbackInit
);

router.get(
    "/filter",
    isLoggedIn,
    isAuthenticated,
    isSubscriptionActive,
    authorize([PERMISSIONS.FEEDBACK_VIEW]),  
    getFeedbacks
);

router.get(
    "/search",
    isLoggedIn,
    isAuthenticated,
    isSubscriptionActive,
    authorize([PERMISSIONS.FEEDBACK_VIEW]),  
    searchFeedbacks
);

module.exports = router;
