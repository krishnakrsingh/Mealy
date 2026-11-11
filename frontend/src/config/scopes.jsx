/**
 * SaaS Plan Features.
 *
 * Used for tenant subscription tier gates (e.g. whether the restaurant's
 * paid plan includes Inventory, Reservations, Kitchen Display, etc.).
 *
 * Staff authorization is governed independently by canonical database-backed
 * permissions (see ./permissions.js).
 */

export const PLAN_FEATURES = {
    DASHBOARD: "DASHBOARD",
    POS: "POS",
    ORDERS: "ORDERS",
    KITCHEN: "KITCHEN",
    RESERVATIONS: "RESERVATIONS",
    CUSTOMERS: "CUSTOMERS",
    INVOICES: "INVOICES",
    MEMBERSHIP: "MEMBERSHIP",
    INVENTORY: "INVENTORY",
    SETTINGS: "SETTINGS",
    REPORTS: "REPORTS",
    FEEDBACK: "FEEDBACK",
    USER: "USER",
    QRMENU: "QRMENU"
};
