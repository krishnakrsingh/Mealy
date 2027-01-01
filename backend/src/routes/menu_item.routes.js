const { Router } = require("express");

const {
  isLoggedIn,
  isAuthenticated,
  authorize,
  isSubscriptionActive,
} = require("../middlewares/auth.middleware");
const { PERMISSIONS } = require("../config/permissions.config");
const { validate, idParam } = require("../utils/validation");
const {
  addMenuItem,
  updateMenuItem,
  deleteMenuItem,
  changeMenuItemVisibility,
  addMenuItemAddon,
  updateMenuItemAddon,
  deleteMenuItemAddon,
  getMenuItemAddons,
  getAllAddons,
  addMenuItemVariant,
  updateMenuItemVariant,
  deleteMenuItemVariant,
  getMenuItemVariants,
  getAllVariants,
  getAllMenuItems,
  getMenuItem,
  uploadMenuItemPhoto,
  removeMenuItemPhoto,
  addRecipeItem,
  getRecipeItems,
  deleteRecipeItem,
  updateRecipeItem,
} = require("../controllers/menu_item.controller");

const router = Router();

router.post(
  "/add",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize([PERMISSIONS.SETTINGS_STORE]),
  addMenuItem
);
router.post(
  "/update/:id",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize([PERMISSIONS.SETTINGS_STORE]),
  updateMenuItem
);
router.post(
  "/update/:id/upload-photo",
  isLoggedIn,
  isAuthenticated,
  authorize([PERMISSIONS.SETTINGS_STORE]),
  validate([idParam("id")]),
  uploadMenuItemPhoto
);
router.post(
  "/update/:id/remove-photo",
  isLoggedIn,
  isAuthenticated,
  authorize([PERMISSIONS.SETTINGS_STORE]),
  validate([idParam("id")]),
  removeMenuItemPhoto
);
router.delete(
  "/delete/:id",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize([PERMISSIONS.SETTINGS_STORE]),
  deleteMenuItem
);
router.patch(
  "/change-visibility/:id",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize([PERMISSIONS.SETTINGS_STORE]),
  changeMenuItemVisibility
);
router.get(
  "/",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize([PERMISSIONS.SETTINGS_VIEW]),
  getAllMenuItems
);
router.get(
  "/:id",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize([PERMISSIONS.SETTINGS_VIEW]),
  getMenuItem
);

/* menu item: Addons */
router.post(
  "/addons/:id/add",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize([PERMISSIONS.SETTINGS_STORE]),
  addMenuItemAddon
);
router.post(
  "/addons/:id/update/:addonId",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize([PERMISSIONS.SETTINGS_STORE]),
  updateMenuItemAddon
);
router.delete(
  "/addons/:id/delete/:addonId",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize([PERMISSIONS.SETTINGS_STORE]),
  deleteMenuItemAddon
);
router.get(
  "/addons/:id",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize([PERMISSIONS.SETTINGS_VIEW]),
  getMenuItemAddons
);
router.get(
  "/addons",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize([PERMISSIONS.SETTINGS_VIEW]),
  getAllAddons
);
/* menu item: Addons */

/* menu item: variants */
router.post(
  "/variants/:id/add",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize([PERMISSIONS.SETTINGS_STORE]),
  addMenuItemVariant
);
router.post(
  "/variants/:id/update/:variantId",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize([PERMISSIONS.SETTINGS_STORE]),
  updateMenuItemVariant
);
router.delete(
  "/variants/:id/delete/:variantId",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize([PERMISSIONS.SETTINGS_STORE]),
  deleteMenuItemVariant
);
router.get(
  "/variants/:id",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize([PERMISSIONS.SETTINGS_VIEW]),
  getMenuItemVariants
);
router.get(
  "/variants",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize([PERMISSIONS.SETTINGS_VIEW]),
  getAllVariants
);
/* menu item: variants */


/* menu item: Recipes */
router.get(
  "/recipe/items",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize([PERMISSIONS.SETTINGS_VIEW]),
  getRecipeItems
);

router.post(
  "/recipe/:id/add",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize([PERMISSIONS.INVENTORY_RECIPES_MANAGE, PERMISSIONS.SETTINGS_STORE]),
  addRecipeItem
);

router.put(
  "/recipe/:id/update/:recipeItemId",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize([PERMISSIONS.INVENTORY_RECIPES_MANAGE, PERMISSIONS.SETTINGS_STORE]),
  updateRecipeItem
);

router.delete(
  "/recipe/:id/delete/:recipeItemId",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize([PERMISSIONS.INVENTORY_RECIPES_MANAGE, PERMISSIONS.SETTINGS_STORE]),
  deleteRecipeItem
);
/* menu item: Recipes */

module.exports = router;
