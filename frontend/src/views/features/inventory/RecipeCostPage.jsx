import React, { useState } from "react";
import { useTranslation } from "react-i18next";
import Page from "../../../components/Page";
import "../../../i18n/features/inventory";
import { useMenuProfitability, useValuation } from "./api";
import {
  Card,
  EmptyState,
  ErrorState,
  LoadingState,
  StatTile,
  StatusPill,
  inputClass,
} from "./ui";

export default function RecipeCostPage() {
  const { t } = useTranslation("inventory");

  const [method, setMethod] = useState("weighted_average");
  const [onlyLossMaking, setOnlyLossMaking] = useState(false);
  const [search, setSearch] = useState("");

  const {
    data: profitability,
    error,
    isLoading,
    mutate,
  } = useMenuProfitability({ onlyLossMaking, search });
  const { data: valuation, isLoading: valuationLoading } = useValuation({ method });

  if (isLoading) return <Page><LoadingState label={t("common.loading")} /></Page>;
  if (error) {
    return (
      <Page>
        <ErrorState
          label={t("recipe_cost.load_error")}
          onRetry={() => mutate()}
          retryLabel={t("common.retry")}
        />
      </Page>
    );
  }

  const summary = profitability?.summary;

  return (
    <Page>
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-2xl text-restro-text">{t("recipe_cost.title")}</h3>
          <p className="text-sm text-gray-500">{t("recipe_cost.subtitle")}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <input
            type="search"
            className={`${inputClass} md:w-56`}
            placeholder={t("common.search")}
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
          <label className="flex items-center gap-2 text-sm text-restro-text">
            <input
              type="checkbox"
              className="checkbox checkbox-sm"
              checked={onlyLossMaking}
              onChange={(event) => setOnlyLossMaking(event.target.checked)}
            />
            {t("recipe_cost.loss_making")}
          </label>
        </div>
      </div>

      {summary ? (
        <div className="mb-6 grid grid-cols-1 gap-4 md:grid-cols-4">
          <StatTile label={t("recipe_cost.total_cost")} value={summary.total_cost.toFixed(2)} />
          <StatTile
            label={t("recipe_cost.total_selling_price")}
            value={summary.total_selling_price.toFixed(2)}
          />
          <StatTile
            label={t("recipe_cost.total_margin")}
            value={summary.total_margin.toFixed(2)}
            tone={summary.total_margin < 0 ? "bad" : "good"}
          />
          <StatTile
            label={t("recipe_cost.loss_making_count")}
            value={summary.loss_making_count}
            tone={summary.loss_making_count ? "bad" : "good"}
          />
        </div>
      ) : null}

      <Card title={t("recipe_cost.menu_item")}>
        {(profitability?.items || []).length === 0 ? (
          <EmptyState label={t("recipe_cost.empty")} />
        ) : (
          <div className="overflow-x-auto">
            <table className="table table-sm table-zebra w-full">
              <thead>
                <tr>
                  <th>{t("recipe_cost.menu_item")}</th>
                  <th>{t("recipe_cost.category")}</th>
                  <th>{t("recipe_cost.selling_price")}</th>
                  <th>{t("recipe_cost.recipe_cost")}</th>
                  <th>{t("recipe_cost.margin")}</th>
                  <th>{t("recipe_cost.margin_percent")}</th>
                </tr>
              </thead>
              <tbody>
                {profitability.items.map((item) => (
                  <tr key={item.menu_item_id}>
                    <td>
                      {item.title}
                      {!item.has_recipe ? (
                        <span className="ml-2 text-xs text-gray-500">
                          ({t("recipe_cost.no_recipe")})
                        </span>
                      ) : null}
                    </td>
                    <td>{item.category_title || "-"}</td>
                    <td>{item.selling_price_formatted}</td>
                    <td>{item.cost_formatted}</td>
                    <td
                      className={item.is_loss_making ? "text-red-500" : "text-green-600"}
                    >
                      {item.margin_formatted}
                    </td>
                    <td>
                      {item.margin_percent}
                      {item.is_loss_making ? (
                        <span className="ml-2">
                          <StatusPill status="cancelled" label={t("recipe_cost.loss_making")} />
                        </span>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Card
        title={t("recipe_cost.valuation")}
        actions={
          <select
            className={`${inputClass} w-48`}
            value={method}
            onChange={(event) => setMethod(event.target.value)}
          >
            <option value="weighted_average">{t("recipe_cost.method_weighted_average")}</option>
            <option value="fifo">{t("recipe_cost.method_fifo")}</option>
          </select>
        }
      >
        {valuationLoading ? (
          <LoadingState label={t("common.loading")} />
        ) : (valuation?.items || []).length === 0 ? (
          <EmptyState label={t("recipe_cost.empty")} />
        ) : (
          <>
            <div className="mb-4 grid grid-cols-1 gap-4 md:grid-cols-2">
              <StatTile
                label={t("recipe_cost.total_cost")}
                value={valuation?.summary?.total_value_formatted ?? "-"}
              />
              <StatTile
                label={t("recipe_cost.menu_item")}
                value={valuation?.summary?.item_count ?? 0}
              />
            </div>
            <div className="overflow-x-auto">
              <table className="table table-sm w-full">
                <thead>
                  <tr>
                    <th>{t("recipe_cost.menu_item")}</th>
                    <th>{t("common.quantity")}</th>
                    <th>{t("recipe_cost.total_cost")}</th>
                  </tr>
                </thead>
                <tbody>
                  {valuation.items.map((item) => (
                    <tr key={item.inventory_item_id}>
                      <td>{item.title}</td>
                      <td>
                        {item.total_quantity} {item.unit}
                      </td>
                      <td>{item.total_value_formatted}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </Card>
    </Page>
  );
}
