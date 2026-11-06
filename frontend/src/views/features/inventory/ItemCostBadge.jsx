/**
 * ItemCostBadge.
 *
 * A small badge that shows the ingredient cost, the selling price and the
 * margin of a menu item. It is used on the menu item screen so a manager can
 * see at a glance whether a dish is profitable.
 *
 * The component is self contained: it fetches the costing data itself and
 * degrades gracefully when the menu item has no recipe.
 */

import React from "react";
import { useTranslation } from "react-i18next";
import { IconAlertTriangle } from "@tabler/icons-react";
import { iconStroke } from "../../../config/config";
import { useMenuItemCost } from "./api";

export default function ItemCostBadge({ menuItemId, variantId = null, addonIds = [], showPrice = true }) {
  const { t } = useTranslation("inventory");
  const { data, error, isLoading } = useMenuItemCost(menuItemId, { variantId, addonIds });

  if (!menuItemId) return null;

  if (isLoading) {
    return (
      <span className="badge badge-sm badge-ghost">
        <span className="loading loading-spinner loading-xs" />
      </span>
    );
  }

  if (error || !data) {
    return (
      <span className="badge badge-sm badge-ghost" title={t("common.error_loading")}>
        <IconAlertTriangle size={12} stroke={iconStroke} />
      </span>
    );
  }

  const hasRecipe = (data.ingredients || []).length > 0;
  const lossMaking = data.is_loss_making;

  const tone = !hasRecipe
    ? "badge-ghost"
    : lossMaking
      ? "badge-error text-white"
      : data.margin_percent >= 60
        ? "badge-success text-white"
        : "badge-warning";

  return (
    <span
      className={`badge badge-sm ${tone} whitespace-nowrap`}
      title={
        hasRecipe
          ? `${t("recipe_cost.recipe_cost")}: ${data.cost_formatted} · ${
              t("recipe_cost.margin")
            }: ${data.margin_formatted} (${data.margin_percent}%)`
          : t("recipe_cost.no_recipe")
      }
    >
      {hasRecipe ? (
        <>
          {data.cost_formatted}
          {showPrice ? ` / ${data.selling_price_formatted}` : ""}
          <span className="ml-1 opacity-80">({data.margin_percent}%)</span>
        </>
      ) : (
        t("recipe_cost.no_recipe")
      )}
    </span>
  );
}
