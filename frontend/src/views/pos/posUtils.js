/**
 * Pure POS helpers extracted from POSPage.jsx.
 * No DOM, no toasts, no state — just the math and guards.
 */

export function canPrepareMenuItem(menuItem, quantity = 1, selectedVariantId = null, selectedAddonIds = []) {
  if (!menuItem) return false;
  const usageMap = {};

  (menuItem.recipeItems || []).forEach((recipe) => {
    const appliesToBase = recipe.variant_id === 0 && recipe.addon_id === 0;
    const appliesToVariant = recipe.variant_id > 0 && recipe.variant_id == selectedVariantId;
    const appliesToAddon = recipe.addon_id > 0 && (selectedAddonIds || []).includes(recipe.addon_id.toString());

    if (appliesToBase || appliesToVariant || appliesToAddon) {
      const invId = recipe.inventory_item_id;
      const requiredQty = parseFloat(recipe.recipe_quantity) * quantity;

      if (!usageMap[invId]) {
        usageMap[invId] = {
          ingredient_title: recipe.ingredient_title,
          total_required: 0,
          current_quantity: parseFloat(recipe.current_quantity || 0),
        };
      }

      usageMap[invId].total_required += requiredQty;
    }
  });

  for (const invId in usageMap) {
    const { ingredient_title, total_required, current_quantity } = usageMap[invId];
    if (current_quantity < total_required) {
      console.warn(
        `Cannot prepare '${menuItem.title}' - Ingredient '${ingredient_title}' is insufficient`
      );
      return false;
    }
  }

  return true;
}

export function calculateOrderSummary(cartItems, serviceCharge) {
  let itemsTotal = 0;
  let taxTotal = 0;
  let serviceChargeTotal = 0;
  let payableTotal = 0;

  (cartItems || []).forEach((item) => {
    const taxRate = Number(item.tax_rate);
    const taxType = item.tax_type;
    const itemPrice = Number(item.price) * Number(item.quantity);

    if (taxType == "exclusive") {
      const tax = (itemPrice * taxRate) / 100;
      const priceWithTax = itemPrice + tax;
      taxTotal += tax;
      itemsTotal += itemPrice;
      payableTotal += priceWithTax;
    } else if (taxType == "inclusive") {
      const tax = itemPrice - (itemPrice * (100 / (100 + taxRate)));
      const priceWithoutTax = itemPrice - tax;
      taxTotal += tax;
      itemsTotal += priceWithoutTax;
      payableTotal += itemPrice;
    } else {
      itemsTotal += itemPrice;
      payableTotal += itemPrice;
    }
  });

  if (serviceCharge) {
    const charge = (Number(itemsTotal) * Number(serviceCharge)) / 100;
    serviceChargeTotal += charge;
    payableTotal += charge;
  }

  return { itemsTotal, taxTotal, serviceChargeTotal, payableTotal };
}

export function comboSelectionComplete(bundle, bundleSelections) {
  const groups = new Set(
    (bundle?.items || []).filter((i) => i.is_choice && i.choice_group).map((i) => i.choice_group)
  );
  const selection = (bundleSelections && bundleSelections[bundle.id]) || {};
  return [...groups].every((group) => selection[group]);
}

export default { canPrepareMenuItem, calculateOrderSummary, comboSelectionComplete };
