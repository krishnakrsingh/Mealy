import React from "react";
import Page from "../components/Page";
import { useDashboard } from "../controllers/dashboard.controller";
import { CURRENCIES } from "../config/currencies.config";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import {
  IconChevronRight,
  IconLoader2,
  IconReceipt2,
  IconShoppingCart,
  IconTicket,
  IconUserPlus,
} from "@tabler/icons-react";
import { iconStroke } from "../config/config";
import {
  KPICard,
  RevenueTrendChart,
  PeakHoursChart,
  DonutWidget,
  TopItemsList,
  LowStockAlerts,
  FeedbackWidget,
  ReservationWidget,
  AovTrendChart,
  HourlyHeatmap,
  calcDelta,
} from "../components/DashboardWidgets";
export default function DashboardPage() {
  const { t } = useTranslation();
  const { data, error, isLoading } = useDashboard();

  if (isLoading) {
    return (
      <Page>
        <div className="flex min-h-[60vh] flex-col items-center justify-center gap-4 text-restro-text">
          <IconLoader2 className="animate-spin text-restro-green" size={40} stroke={iconStroke} />
          <p className="font-medium">{t("dashboard.loading_message")}</p>
        </div>
      </Page>
    );
  }

  if (error) {
    console.error(error);
    return (
      <Page>
        <div className="flex min-h-[60vh] items-center justify-center">
          <div className="rounded-2xl border border-dashed border-red-200 dark:border-red-900/50 bg-red-50 dark:bg-red-950/20 p-10 text-center text-red-600">
            <h3 className="text-lg font-bold">{t("dashboard.error")}</h3>
          </div>
        </div>
      </Page>
    );
  }

  const {
    // Existing data
    reservations,
    topSellingItems,
    ordersCount,
    newCustomerCount,
    repeatedCustomerCount,
    currency: currencyCode,
    // New analytics data
    todayRevenue,
    yesterdayRevenue,
    yesterdayOrders,
    yesterdayNewCustomers,
    revenueTrend,
    salesByHour,
    ordersByType,
    paymentMix,
    lowStockAlerts,
    recentFeedback,
    cancelledOrders,
    // Dashboard v2 (additive)
    revenueVsTarget,
    aovTrend,
    netRevenueAfterDiscounts,
    topCategories,
    topModifiers,
    hourlyHeatmap,
    outstandingAmounts,
    expiringBatches,
    pendingApprovals,
    businessDayStatus,
    outletConsolidation,
  } = data;

  const currency = CURRENCIES.find((c) => c.cc === currencyCode);
  const sym = currency?.symbol || "";

  // Calculate deltas
  const revenueDelta = calcDelta(
    Number(todayRevenue?.total_revenue || 0),
    Number(yesterdayRevenue?.total_revenue || 0)
  );
  const ordersDelta = calcDelta(
    Number(ordersCount || 0),
    Number(yesterdayOrders || 0)
  );
  const aovDelta = calcDelta(
    Number(todayRevenue?.average_order_value || 0),
    Number(yesterdayRevenue?.average_order_value || 0)
  );
  const customersDelta = calcDelta(
    Number(newCustomerCount || 0),
    Number(yesterdayNewCustomers || 0)
  );

  // Greeting based on time
  const hour = new Date().getHours();
  const greeting = hour < 12 ? "Good Morning" : hour < 17 ? "Good Afternoon" : "Good Evening";
  const todayStr = new Intl.DateTimeFormat("en", {
    weekday: "long",
    year: "numeric",
    month: "long",
    day: "numeric",
  }).format(new Date());

  return (
    <Page>
      <div className="px-1 pb-10">
        {/* ─── Header ────────────────────────────────────── */}
        <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-2 mb-8">
          <div>
            <h1 className="text-3xl font-extrabold tracking-tight text-foreground">
              {greeting} 👋
            </h1>
            <p className="mt-1 text-sm text-restro-text">{todayStr}</p>
          </div>
          <Link
            to="/dashboard/reports"
            className="inline-flex items-center gap-1.5 rounded-xl bg-restro-green px-4 py-2.5 text-sm font-bold text-white transition hover:bg-restro-green/90 active:scale-95 shrink-0"
          >
            View Reports <IconChevronRight size={16} stroke={iconStroke} />
          </Link>
        </div>

        {/* ─── KPI Cards ────────────────────────────────── */}
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4 mb-6">
          <KPICard
            label="Today's Revenue"
            value={todayRevenue?.total_revenue || 0}
            delta={revenueDelta}
            icon={IconReceipt2}
            iconColor="#70B56A"
            isMoney
            currencySymbol={sym}
          />
          <KPICard
            label="Orders"
            value={ordersCount || 0}
            delta={ordersDelta}
            icon={IconShoppingCart}
            iconColor="#4ECDC4"
            currencySymbol={sym}
          />
          <KPICard
            label="Avg Order Value"
            value={todayRevenue?.average_order_value || 0}
            delta={aovDelta}
            icon={IconTicket}
            iconColor="#A78BFA"
            isMoney
            currencySymbol={sym}
          />
          <KPICard
            label="New Customers"
            value={newCustomerCount || 0}
            delta={customersDelta}
            icon={IconUserPlus}
            iconColor="#F97316"
            currencySymbol={sym}
          />
        </div>

        {/* ─── Revenue Trend (Full Width) ────────────────── */}
        <div className="mb-6">
          <RevenueTrendChart data={revenueTrend} currencySymbol={sym} />
        </div>

        {/* ─── Row 2: Top Items + Order Type Donut ───────── */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 mb-6">
          <TopItemsList items={topSellingItems} currencySymbol={sym} />
          <DonutWidget
            title="Order Type Breakdown"
            data={ordersByType}
            labelKey="order_type"
            valueKey="count"
            isMoney={false}
            currencySymbol={sym}
          />
        </div>

        {/* ─── Row 3: Payment Mix + Peak Hours ───────────── */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 mb-6">
          <DonutWidget
            title="Payment Mix"
            data={paymentMix}
            labelKey="payment_type"
            valueKey="total"
            isMoney
            currencySymbol={sym}
          />
          <PeakHoursChart data={salesByHour} currencySymbol={sym} />
        </div>

        {/* ─── Row 4: Low Stock + Feedback + Reservations ── */}
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-6 mb-6">
          <LowStockAlerts items={lowStockAlerts} />
          <FeedbackWidget feedbacks={recentFeedback} />
          <ReservationWidget reservations={reservations} />
        </div>

        {/* ─── Quick Stats Footer ────────────────────────── */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
          <div className="rounded-xl border border-restro-border-green bg-background p-4 text-center">
            <p className="text-2xl font-extrabold text-foreground">{repeatedCustomerCount || 0}</p>
            <p className="text-xs font-semibold text-restro-text mt-1">Repeat Customers</p>
          </div>
          <div className="rounded-xl border border-restro-border-green bg-background p-4 text-center">
            <p className="text-2xl font-extrabold text-foreground">{cancelledOrders || 0}</p>
            <p className="text-xs font-semibold text-restro-text mt-1">Cancelled Orders</p>
          </div>
          <div className="rounded-xl border border-restro-border-green bg-background p-4 text-center">
            <p className="text-2xl font-extrabold text-foreground">
              {sym}{Number(todayRevenue?.tax_total || 0).toFixed(0)}
            </p>
            <p className="text-xs font-semibold text-restro-text mt-1">Tax Collected</p>
          </div>
          <div className="rounded-xl border border-restro-border-green bg-background p-4 text-center">
            <p className="text-2xl font-extrabold text-foreground">
              {sym}{Number(todayRevenue?.service_charge_total || 0).toFixed(0)}
            </p>
            <p className="text-xs font-semibold text-restro-text mt-1">Service Charge</p>
          </div>
        </div>

        {/* ─── V2: Revenue vs Target + Business Day ───────── */}
        <div className="mt-6 grid grid-cols-1 lg:grid-cols-3 gap-4">
          <div className="rounded-xl border border-restro-border-green bg-background p-5">
            <p className="text-xs font-semibold uppercase tracking-wide text-restro-text">
              Revenue vs Target
            </p>
            <p className="mt-2 text-2xl font-extrabold text-foreground">
              {sym}{Number(revenueVsTarget?.revenue || 0).toFixed(0)}
            </p>
            <p className="mt-1 text-xs text-restro-text">
              Target: {revenueVsTarget?.target === null || revenueVsTarget?.target === undefined
                ? "not set"
                : `${sym}${Number(revenueVsTarget.target).toFixed(0)}`}
              {revenueVsTarget?.achievementPercent !== null && revenueVsTarget?.achievementPercent !== undefined
                ? ` · ${revenueVsTarget.achievementPercent}%`
                : ""}
            </p>
          </div>

          <div className="rounded-xl border border-restro-border-green bg-background p-5">
            <p className="text-xs font-semibold uppercase tracking-wide text-restro-text">
              Net Revenue After Discounts
            </p>
            <p className="mt-2 text-2xl font-extrabold text-foreground">
              {sym}{Number(netRevenueAfterDiscounts?.net_revenue || 0).toFixed(0)}
            </p>
            <p className="mt-1 text-xs text-restro-text">
              Discounts {sym}
              {Number(netRevenueAfterDiscounts?.discounts || 0).toFixed(0)} · Gross {sym}
              {Number(netRevenueAfterDiscounts?.gross_sales || 0).toFixed(0)}
            </p>
          </div>

          <div className="rounded-xl border border-restro-border-green bg-background p-5">
            <p className="text-xs font-semibold uppercase tracking-wide text-restro-text">
              Business Day
            </p>
            <p className="mt-2 text-2xl font-extrabold text-foreground">
              {businessDayStatus?.status ? businessDayStatus.status.toUpperCase() : "—"}
            </p>
            <p className="mt-1 text-xs text-restro-text">
              {businessDayStatus?.business_date || "no business day opened"}
              {businessDayStatus?.opened_at ? ` · opened ${businessDayStatus.opened_at}` : ""}
            </p>
          </div>
        </div>

        {/* ─── V2: Average order value + Busy hours ───────── */}
        <div className="mt-6 grid grid-cols-1 lg:grid-cols-2 gap-6">
          <AovTrendChart data={aovTrend} currencySymbol={sym} />
          <HourlyHeatmap data={hourlyHeatmap} />
        </div>

        {/* ─── V2: Top Categories + Top Modifiers ─────────── */}
        <div className="mt-6 grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="rounded-xl border border-restro-border-green bg-background p-5">
            <p className="font-bold text-foreground">Top Categories</p>
            {topCategories?.length ? (
              <ul className="mt-3 space-y-2">
                {topCategories.slice(0, 8).map((row) => (
                  <li key={row.category} className="flex items-center justify-between text-sm">
                    <span className="text-restro-text">{row.category}</span>
                    <span className="font-semibold text-foreground">
                      {sym}{Number(row.revenue || 0).toFixed(0)}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-3 text-sm text-restro-text">No category sales yet.</p>
            )}
          </div>

          <div className="rounded-xl border border-restro-border-green bg-background p-5">
            <p className="font-bold text-foreground">Top Modifiers & Addons</p>
            {topModifiers?.length ? (
              <ul className="mt-3 space-y-2">
                {topModifiers.slice(0, 8).map((row, index) => (
                  <li key={`${row.modifier_type}-${row.modifier}-${index}`} className="flex items-center justify-between text-sm">
                    <span className="text-restro-text">
                      {row.modifier}
                      <span className="ml-2 text-[10px] uppercase text-restro-gray">{row.modifier_type}</span>
                    </span>
                    <span className="font-semibold text-foreground">
                      {sym}{Number(row.revenue || 0).toFixed(0)}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-3 text-sm text-restro-text">No modifier sales yet.</p>
            )}
          </div>
        </div>

        {/* ─── V2: Outstanding + Approvals + Expiring ─────── */}
        <div className="mt-6 grid grid-cols-1 lg:grid-cols-3 gap-4">
          <div className="rounded-xl border border-restro-border-green bg-background p-5">
            <p className="text-xs font-semibold uppercase tracking-wide text-restro-text">
              Outstanding Amounts
            </p>
            <ul className="mt-3 space-y-2 text-sm">
              <li className="flex justify-between">
                <span className="text-restro-text">Unpaid invoices</span>
                <span className="font-semibold text-foreground">
                  {sym}{Number(outstandingAmounts?.unpaidInvoices?.amount || 0).toFixed(0)}
                </span>
              </li>
              <li className="flex justify-between">
                <span className="text-restro-text">Pending refunds</span>
                <span className="font-semibold text-foreground">
                  {sym}{Number(outstandingAmounts?.pendingRefunds?.amount || 0).toFixed(0)}
                </span>
              </li>
              <li className="flex justify-between">
                <span className="text-restro-text">Gift card liability</span>
                <span className="font-semibold text-foreground">
                  {sym}{Number(outstandingAmounts?.giftCardLiability?.amount || 0).toFixed(0)}
                </span>
              </li>
            </ul>
          </div>

          <div className="rounded-xl border border-restro-border-green bg-background p-5">
            <p className="text-xs font-semibold uppercase tracking-wide text-restro-text">
              Pending Approvals
            </p>
            <ul className="mt-3 space-y-2 text-sm">
              <li className="flex justify-between">
                <span className="text-restro-text">Discounts</span>
                <span className="font-semibold text-foreground">{pendingApprovals?.discountApprovals ?? 0}</span>
              </li>
              <li className="flex justify-between">
                <span className="text-restro-text">Refunds</span>
                <span className="font-semibold text-foreground">{pendingApprovals?.refundApprovals ?? 0}</span>
              </li>
              <li className="flex justify-between">
                <span className="text-restro-text">Leave</span>
                <span className="font-semibold text-foreground">{pendingApprovals?.leaveApprovals ?? 0}</span>
              </li>
              <li className="flex justify-between">
                <span className="text-restro-text">Purchase orders</span>
                <span className="font-semibold text-foreground">
                  {pendingApprovals?.purchaseOrderApprovals ?? 0}
                </span>
              </li>
            </ul>
          </div>

          <div className="rounded-xl border border-restro-border-green bg-background p-5">
            <p className="text-xs font-semibold uppercase tracking-wide text-restro-text">
              Expiring Batches
            </p>
            {expiringBatches?.length ? (
              <ul className="mt-3 space-y-2 text-sm">
                {expiringBatches.slice(0, 6).map((batch) => (
                  <li key={batch.id} className="flex items-center justify-between gap-3">
                    <span className="truncate text-restro-text">{batch.item}</span>
                    <span className="whitespace-nowrap font-semibold text-foreground">
                      {batch.expires_at ? String(batch.expires_at).slice(0, 10) : "—"}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-3 text-sm text-restro-text">No batch expires soon.</p>
            )}
          </div>
        </div>

        {/* ─── V2: Outlet consolidation ────────────────────── */}
        {outletConsolidation?.outlets?.length ? (
          <div className="mt-6 overflow-hidden rounded-xl border border-restro-border-green bg-background shadow-sm">
            <div className="border-b border-restro-border-green bg-restro-bg-gray/30 px-5 py-4">
              <h2 className="font-bold text-foreground">Outlet Consolidation</h2>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-restro-border-green text-restro-text">
                    <th className="px-5 py-3 font-semibold">Outlet</th>
                    <th className="px-5 py-3 text-right font-semibold">Today Revenue</th>
                    <th className="px-5 py-3 text-right font-semibold">Today Orders</th>
                    <th className="px-5 py-3 text-right font-semibold">Month Revenue</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-restro-border-green">
                  {outletConsolidation.outlets.map((outlet) => (
                    <tr key={outlet.outletId}>
                      <td className="px-5 py-3">{outlet.name}</td>
                      <td className="px-5 py-3 text-right tabular-nums">
                        {sym}{Number(outlet.todayRevenue || 0).toFixed(0)}
                      </td>
                      <td className="px-5 py-3 text-right tabular-nums">{outlet.todayOrders || 0}</td>
                      <td className="px-5 py-3 text-right tabular-nums">
                        {sym}{Number(outlet.monthRevenue || 0).toFixed(0)}
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot className="border-t border-restro-border-green bg-restro-bg-gray/30">
                  <tr className="font-semibold text-foreground">
                    <td className="px-5 py-3">Total</td>
                    <td className="px-5 py-3 text-right tabular-nums">
                      {sym}{Number(outletConsolidation?.totals?.todayRevenue || 0).toFixed(0)}
                    </td>
                    <td className="px-5 py-3 text-right tabular-nums">
                      {Number(outletConsolidation?.totals?.todayOrders || 0)}
                    </td>
                    <td className="px-5 py-3 text-right tabular-nums">
                      {sym}{Number(outletConsolidation?.totals?.monthRevenue || 0).toFixed(0)}
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </div>
        ) : null}
      </div>
    </Page>
  );
}
