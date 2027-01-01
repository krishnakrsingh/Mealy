import { FEATURE_ROUTES } from "./featureRoutes";

/**
 * Single source of truth for Mealy's unified workspace tab strips.
 * Keeps every deep-link URL working while making related screens feel like
 * one calm product hub instead of separate sidebar entries.
 */
export const HUB_TABS = {
  tables: [
    { label: "Floor Plan", to: FEATURE_ROUTES.dining.floorPlan, exact: true },
    { label: "Table Map", to: FEATURE_ROUTES.dining.tableMap, exact: true },
    { label: "Floors & Areas", to: FEATURE_ROUTES.dining.floors, exact: true },
  ],
  loyalty: [
    { label: "Program", to: FEATURE_ROUTES.dining.loyalty, exact: true },
    { label: "Members", to: FEATURE_ROUTES.dining.loyaltyMembers, exact: true },
    { label: "Gift Cards", to: FEATURE_ROUTES.dining.giftCards, exact: true },
  ],
  delivery: [
    { label: "Live Board", to: FEATURE_ROUTES.delivery.board, exact: true },
    { label: "Zones", to: FEATURE_ROUTES.delivery.zones, exact: true },
    { label: "Couriers", to: FEATURE_ROUTES.delivery.couriers, exact: true },
  ],
  ai: [
    { label: "Ask Mealy", to: "/dashboard/ai/assistant", exact: true },
    { label: "Scan Menu Photo", to: "/dashboard/ai/import", exact: true },
    { label: "Scan Recipe", to: "/dashboard/ai/recipe-import", exact: true },
    { label: "AI Report", to: "/dashboard/ai/report", exact: true },
    { label: "Proposals", to: "/dashboard/ai/proposals", exact: true },
  ],
};
