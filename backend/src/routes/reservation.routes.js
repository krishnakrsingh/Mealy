const { Router } = require("express");

const {
  isLoggedIn,
  isAuthenticated,
  authorize,
  isSubscriptionActive,
} = require("../middlewares/auth.middleware");
const { PERMISSIONS } = require("../config/permissions.config");
const {
  addReservation,
  updateReservation,
  cancelReservation,
  deleteReservation,
  searchReservation,
  getReservations,
  initReservation,
} = require("../controllers/reservation.controller");

const router = Router();

router.post(
  "/add",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize([PERMISSIONS.RESERVATIONS_MANAGE, PERMISSIONS.RESERVATIONS_CREATE]),
  addReservation
);
router.post(
  "/update/:id",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize([PERMISSIONS.RESERVATIONS_MANAGE, PERMISSIONS.RESERVATIONS_UPDATE]),
  updateReservation
);
router.post(
  "/cancel/:id",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize([PERMISSIONS.RESERVATIONS_MANAGE, PERMISSIONS.RESERVATIONS_CANCEL]),
  cancelReservation
);
router.delete(
  "/delete/:id",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize([PERMISSIONS.RESERVATIONS_MANAGE, PERMISSIONS.RESERVATIONS_CANCEL]),
  deleteReservation
);

router.get(
  "/search",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize([
    PERMISSIONS.RESERVATIONS_VIEW,
    PERMISSIONS.RESERVATIONS_MANAGE,
  ]),
  searchReservation
);
router.get(
  "/",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize([
    PERMISSIONS.RESERVATIONS_VIEW,
    PERMISSIONS.RESERVATIONS_MANAGE,
  ]),
  getReservations
);

router.get(
  "/init",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize([
    PERMISSIONS.RESERVATIONS_VIEW,
    PERMISSIONS.RESERVATIONS_MANAGE,
  ]),
  initReservation
);


module.exports = router;
