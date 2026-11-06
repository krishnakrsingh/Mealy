/**
 * Import / export entity registry.
 *
 * Everything the import and export engines know about a table lives here:
 * the columns, their types, whether they are required, how a value is
 * validated, how a foreign key is resolved and which columns form the
 * business key used for an upsert.
 *
 * The registry is *data*, not code: adding an entity never means touching the
 * engine. It is also the single source of truth for the blank CSV template
 * and for the auto-mapper that proposes a column mapping for an unknown file.
 *
 * Column types
 *   string | text | email | phone | number | money | integer | bool
 *   date | datetime | time | enum | ref
 *
 * `money` values are written in major units (as a human reads them: "249.50")
 * and are converted through `src/utils/money.js` at the persistence boundary
 * so the stored value never carries float drift.
 */

"use strict";

const { AppError } = require("../utils/errors");

/**
 * @typedef {object} RefSpec
 * @property {string} entity the entity key to look the value up in
 * @property {string[]} matchColumns the columns of that entity to match on
 * @property {Object<string,string>} [scope] target column -> field of this row
 */

/**
 * @typedef {object} ColumnSpec
 * @property {string} field canonical field name
 * @property {string} column database column
 * @property {string} label human label
 * @property {string} type column type
 * @property {boolean} [required]
 * @property {string[]} [options] allowed values for `enum`
 * @property {number} [min]
 * @property {number} [max]
 * @property {number} [maxLength]
 * @property {RefSpec} [ref]
 * @property {string[]} [aliases] alternative header names
 * @property {*} [default]
 * @property {boolean} [readOnly] exported but never imported
 * @property {boolean} [upsertKey] part of the business key
 */

/**
 * @typedef {object} EntitySpec
 * @property {string} key
 * @property {string} label
 * @property {string} table
 * @property {string} labelColumn
 * @property {string[]} upsertKey fields forming the business key
 * @property {ColumnSpec[]} columns
 * @property {boolean} [readOnly]
 * @property {string} [dateColumn] column used by the export date filter
 * @property {string} [orderBy]
 * @property {string} [description]
 */

/* -------------------------------------------------------------------------- */
/* Columns                                                                      */
/* -------------------------------------------------------------------------- */

/** Common aliases so a typical POS export maps without manual work. */
const NAME_ALIASES = ["name", "title", "item name", "item_name", "dish", "dish name"];
const PRICE_ALIASES = ["price", "rate", "amount", "mrp", "sale price", "unit price"];

/**
 * @param {Partial<ColumnSpec>} spec
 * @returns {ColumnSpec}
 */
function col(spec) {
  return {
    required: false,
    aliases: [],
    readOnly: false,
    upsertKey: false,
    ...spec,
  };
}

/* -------------------------------------------------------------------------- */
/* Entities                                                                     */
/* -------------------------------------------------------------------------- */

/** @type {EntitySpec[]} */
const ENTITIES = [
  {
    key: "categories",
    label: "Categories",
    table: "categories",
    labelColumn: "title",
    upsertKey: ["title"],
    orderBy: "title",
    description: "The menu sections (Starters, Mains, Desserts...).",
    columns: [
      col({ field: "title", column: "title", label: "Category name", type: "string", required: true, upsertKey: true, aliases: NAME_ALIASES, maxLength: 100 }),
      col({ field: "parent", column: "parent_id", label: "Parent category", type: "ref", ref: { entity: "categories", matchColumns: ["title"] }, aliases: ["parent category", "parent name"] }),
      col({ field: "image", column: "image", label: "Image URL", type: "string", maxLength: 2000 }),
      col({ field: "is_enabled", column: "is_enabled", label: "Enabled", type: "bool", default: true, aliases: ["active", "enabled", "is active"] }),
      col({ field: "is_guest_visible", column: "is_guest_visible", label: "Visible on the QR menu", type: "bool", default: true }),
      col({ field: "sort_order", column: "sort_order", label: "Sort order", type: "integer", default: 100 }),
    ],
  },
  {
    key: "menu_items",
    label: "Menu items",
    table: "menu_items",
    labelColumn: "title",
    upsertKey: ["title"],
    orderBy: "title",
    description: "The dishes and products you sell.",
    columns: [
      col({ field: "title", column: "title", label: "Item name", type: "string", required: true, upsertKey: true, aliases: NAME_ALIASES, maxLength: 255 }),
      col({ field: "description", column: "description", label: "Description", type: "text", maxLength: 500 }),
      col({ field: "price", column: "price", label: "Price", type: "money", required: true, aliases: PRICE_ALIASES, min: 0 }),
      col({ field: "net_price", column: "net_price", label: "Net price", type: "money", aliases: ["net price", "price without tax"], min: 0 }),
      col({ field: "category", column: "category", label: "Category", type: "ref", ref: { entity: "categories", matchColumns: ["title"] }, aliases: ["category name", "section"] }),
      col({ field: "tax", column: "tax_id", label: "Tax", type: "ref", ref: { entity: "taxes", matchColumns: ["title"] }, aliases: ["tax name", "gst"] }),
      col({ field: "image", column: "image", label: "Image URL", type: "string", maxLength: 2000 }),
      col({ field: "hsn_code", column: "hsn_code", label: "HSN code", type: "string", maxLength: 12 }),
      col({ field: "is_veg", column: "is_veg", label: "Vegetarian", type: "bool", default: true }),
      col({ field: "is_enabled", column: "is_enabled", label: "Enabled", type: "bool", default: true, aliases: ["active", "enabled", "is active"] }),
      col({ field: "prep_time_minutes", column: "prep_time_minutes", label: "Prep time (minutes)", type: "integer", min: 0 }),
      col({ field: "sort_order", column: "sort_order", label: "Sort order", type: "integer", default: 100 }),
    ],
  },
  {
    key: "variants",
    label: "Menu item variants",
    table: "menu_item_variants",
    labelColumn: "title",
    upsertKey: ["item", "title"],
    orderBy: "title",
    description: "Sizes and options of a menu item (Half / Full).",
    columns: [
      col({ field: "item", column: "item_id", label: "Menu item", type: "ref", required: true, upsertKey: true, ref: { entity: "menu_items", matchColumns: ["title"] }, aliases: ["item name", "parent item", "menu item name"] }),
      col({ field: "title", column: "title", label: "Variant name", type: "string", required: true, upsertKey: true, aliases: NAME_ALIASES, maxLength: 255 }),
      col({ field: "price", column: "price", label: "Price", type: "money", required: true, aliases: PRICE_ALIASES, min: 0 }),
    ],
  },
  {
    key: "addons",
    label: "Menu item add-ons",
    table: "menu_item_addons",
    labelColumn: "title",
    upsertKey: ["item", "title"],
    orderBy: "title",
    description: "Extras that can be added to a menu item.",
    columns: [
      col({ field: "item", column: "item_id", label: "Menu item", type: "ref", required: true, upsertKey: true, ref: { entity: "menu_items", matchColumns: ["title"] }, aliases: ["item name", "parent item", "menu item name"] }),
      col({ field: "title", column: "title", label: "Add-on name", type: "string", required: true, upsertKey: true, aliases: NAME_ALIASES, maxLength: 255 }),
      col({ field: "price", column: "price", label: "Price", type: "money", required: true, aliases: PRICE_ALIASES, min: 0 }),
    ],
  },
  {
    key: "modifier_groups",
    label: "Modifier groups",
    table: "modifier_groups",
    labelColumn: "name",
    upsertKey: ["name"],
    orderBy: "sort_order",
    description: "Groups of modifiers (Size, Spice level, Extra cheese).",
    columns: [
      col({ field: "name", column: "name", label: "Group name", type: "string", required: true, upsertKey: true, aliases: NAME_ALIASES, maxLength: 150 }),
      col({ field: "description", column: "description", label: "Description", type: "text", maxLength: 255 }),
      col({ field: "min_select", column: "min_select", label: "Minimum selections", type: "integer", default: 0, min: 0 }),
      col({ field: "max_select", column: "max_select", label: "Maximum selections", type: "integer", default: 1, min: 0 }),
      col({ field: "is_required", column: "is_required", label: "Required", type: "bool", default: false }),
      col({ field: "is_active", column: "is_active", label: "Active", type: "bool", default: true }),
      col({ field: "sort_order", column: "sort_order", label: "Sort order", type: "integer", default: 100 }),
    ],
  },
  {
    key: "taxes",
    label: "Taxes",
    table: "taxes",
    labelColumn: "title",
    upsertKey: ["title"],
    orderBy: "title",
    description: "Your tax rates (GST 5%, Service Charge...).",
    columns: [
      col({ field: "title", column: "title", label: "Tax name", type: "string", required: true, upsertKey: true, aliases: NAME_ALIASES, maxLength: 50 }),
      col({ field: "rate", column: "rate", label: "Rate (%)", type: "number", required: true, min: 0, max: 100 }),
      col({ field: "type", column: "type", label: "Type", type: "enum", options: ["inclusive", "exclusive", "other"], default: "other", aliases: ["tax type"] }),
      col({ field: "is_gst", column: "is_gst", label: "Is GST", type: "bool", default: true }),
    ],
  },
  {
    key: "payment_types",
    label: "Payment types",
    table: "payment_types",
    labelColumn: "title",
    upsertKey: ["title"],
    orderBy: "sort_order",
    description: "Cash, card, UPI and the other tenders you accept.",
    columns: [
      col({ field: "title", column: "title", label: "Payment type", type: "string", required: true, upsertKey: true, aliases: NAME_ALIASES, maxLength: 255 }),
      col({ field: "method_type", column: "method_type", label: "Method", type: "enum", options: ["cash", "card", "upi", "netbanking", "wallet", "gift_card", "credit", "online", "aggregator", "other"], default: "cash" }),
      col({ field: "code", column: "code", label: "Code", type: "string", maxLength: 50 }),
      col({ field: "icon", column: "icon", label: "Icon", type: "string", maxLength: 255 }),
      col({ field: "is_active", column: "is_active", label: "Active", type: "bool", default: true, aliases: ["enabled"] }),
      col({ field: "sort_order", column: "sort_order", label: "Sort order", type: "integer", default: 100 }),
    ],
  },
  {
    key: "floors",
    label: "Floors",
    table: "floors",
    labelColumn: "name",
    upsertKey: ["name"],
    orderBy: "sort_order",
    description: "The areas of the restaurant (Ground floor, Terrace...).",
    columns: [
      col({ field: "name", column: "name", label: "Floor name", type: "string", required: true, upsertKey: true, aliases: NAME_ALIASES, maxLength: 120 }),
      col({ field: "sort_order", column: "sort_order", label: "Sort order", type: "integer", default: 100 }),
      col({ field: "is_active", column: "is_active", label: "Active", type: "bool", default: true }),
    ],
  },
  {
    key: "tables",
    label: "Tables",
    table: "store_tables",
    labelColumn: "table_title",
    upsertKey: ["table_title"],
    orderBy: "table_title",
    description: "The dining tables of the restaurant.",
    columns: [
      col({ field: "table_title", column: "table_title", label: "Table", type: "string", required: true, upsertKey: true, aliases: ["table", "table name", "table no", "name"], maxLength: 100 }),
      col({ field: "floor", column: "floor_id", label: "Floor", type: "ref", ref: { entity: "floors", matchColumns: ["name"] }, aliases: ["floor name", "area", "section"] }),
      col({ field: "seating_capacity", column: "seating_capacity", label: "Seats", type: "integer", min: 0, aliases: ["capacity", "seats", "seating"] }),
      col({ field: "status", column: "status", label: "Status", type: "enum", options: ["available", "occupied", "reserved", "ordering", "preparing", "ready", "billing", "cleaning", "unavailable"], default: "available" }),
      col({ field: "notes", column: "notes", label: "Notes", type: "text", maxLength: 500 }),
    ],
  },
  {
    key: "customers",
    label: "Customers",
    table: "customers",
    labelColumn: "name",
    upsertKey: ["phone"],
    orderBy: "name",
    description: "Your customer directory. The phone number is the business key.",
    columns: [
      col({ field: "phone", column: "phone", label: "Phone", type: "phone", required: true, upsertKey: true, aliases: ["mobile", "phone number", "contact", "contact no"], maxLength: 20 }),
      col({ field: "name", column: "name", label: "Customer name", type: "string", required: true, aliases: NAME_ALIASES, maxLength: 255 }),
      col({ field: "email", column: "email", label: "E-mail", type: "email", maxLength: 255 }),
      col({ field: "birth_date", column: "birth_date", label: "Birth date", type: "date", aliases: ["dob", "birthday"] }),
      col({ field: "gender", column: "gender", label: "Gender", type: "enum", options: ["male", "female", "other"] }),
      col({ field: "is_member", column: "is_member", label: "Member", type: "bool", default: false }),
      col({ field: "marketing_opt_in", column: "marketing_opt_in", label: "Marketing opt-in", type: "bool", default: false }),
      col({ field: "notes", column: "notes", label: "Notes", type: "text", maxLength: 500 }),
    ],
  },
  {
    key: "suppliers",
    label: "Suppliers",
    table: "suppliers",
    labelColumn: "name",
    upsertKey: ["name"],
    orderBy: "name",
    description: "Your vendors.",
    columns: [
      col({ field: "name", column: "name", label: "Supplier name", type: "string", required: true, upsertKey: true, aliases: NAME_ALIASES, maxLength: 200 }),
      col({ field: "contact_person", column: "contact_person", label: "Contact person", type: "string", maxLength: 150 }),
      col({ field: "phone", column: "phone", label: "Phone", type: "phone", maxLength: 20 }),
      col({ field: "email", column: "email", label: "E-mail", type: "email", maxLength: 255 }),
      col({ field: "address", column: "address", label: "Address", type: "text", maxLength: 500 }),
      col({ field: "gstin", column: "gstin", label: "GSTIN", type: "string", maxLength: 20 }),
      col({ field: "payment_terms", column: "payment_terms", label: "Payment terms", type: "string", maxLength: 120 }),
      col({ field: "credit_limit", column: "credit_limit", label: "Credit limit", type: "money", min: 0 }),
      col({ field: "is_active", column: "is_active", label: "Active", type: "bool", default: true }),
    ],
  },
  {
    key: "inventory_items",
    label: "Inventory items",
    table: "inventory_items",
    labelColumn: "title",
    upsertKey: ["title"],
    orderBy: "title",
    description: "Your raw material and stock keeping units.",
    columns: [
      col({ field: "title", column: "title", label: "Item name", type: "string", required: true, upsertKey: true, aliases: NAME_ALIASES, maxLength: 255 }),
      col({ field: "unit", column: "unit", label: "Unit", type: "enum", options: ["pc", "kg", "g", "l", "ml"], default: "pc" }),
      col({ field: "quantity", column: "quantity", label: "Quantity", type: "number", default: 0, min: 0 }),
      col({ field: "min_quantity_threshold", column: "min_quantity_threshold", label: "Reorder level", type: "number", default: 0, min: 0, aliases: ["min quantity", "minimum quantity", "reorder level"] }),
      col({ field: "cost_price", column: "cost_price", label: "Cost price", type: "money", min: 0 }),
      col({ field: "barcode", column: "barcode", label: "Barcode", type: "string", maxLength: 96 }),
      col({ field: "is_active", column: "is_active", label: "Active", type: "bool", default: true }),
      col({ field: "notes", column: "notes", label: "Notes", type: "text", maxLength: 500 }),
    ],
  },
  {
    key: "recipes",
    label: "Recipes",
    table: "menu_item_recipes",
    labelColumn: "id",
    upsertKey: ["menu_item", "variant", "addon", "inventory_item"],
    orderBy: "id",
    description: "The bill of materials of a menu item.",
    columns: [
      col({ field: "menu_item", column: "menu_item_id", label: "Menu item", type: "ref", required: true, upsertKey: true, ref: { entity: "menu_items", matchColumns: ["title"] }, aliases: ["item", "item name", "dish"] }),
      col({ field: "variant", column: "variant_id", label: "Variant", type: "ref", upsertKey: true, ref: { entity: "variants", matchColumns: ["title"], scope: { item_id: "menu_item" } }, aliases: ["variant name", "size"] }),
      col({ field: "addon", column: "addon_id", label: "Add-on", type: "ref", upsertKey: true, ref: { entity: "addons", matchColumns: ["title"], scope: { item_id: "menu_item" } }, aliases: ["addon name", "extra"] }),
      col({ field: "inventory_item", column: "inventory_item_id", label: "Ingredient", type: "ref", required: true, upsertKey: true, ref: { entity: "inventory_items", matchColumns: ["title"] }, aliases: ["ingredient", "ingredient name", "stock item", "raw material"] }),
      col({ field: "quantity", column: "quantity", label: "Quantity", type: "number", required: true, min: 0 }),
      col({ field: "wastage_percent", column: "wastage_percent", label: "Wastage %", type: "number", default: 0, min: 0, max: 100 }),
    ],
  },
  {
    key: "employees",
    label: "Employees",
    table: "employees",
    labelColumn: "full_name",
    upsertKey: ["full_name"],
    orderBy: "full_name",
    description: "Your staff records (payroll, attendance, contracts).",
    columns: [
      col({ field: "full_name", column: "full_name", label: "Full name", type: "string", required: true, upsertKey: true, aliases: NAME_ALIASES, maxLength: 200 }),
      col({ field: "employee_code", column: "employee_code", label: "Employee code", type: "string", maxLength: 50 }),
      col({ field: "email", column: "email", label: "E-mail", type: "email", maxLength: 255 }),
      col({ field: "phone", column: "phone", label: "Phone", type: "phone", maxLength: 20 }),
      col({ field: "designation", column: "designation", label: "Designation", type: "string", maxLength: 120 }),
      col({ field: "employment_type", column: "employment_type", label: "Employment type", type: "enum", options: ["full_time", "part_time", "contract", "intern", "probation", "seasonal"], default: "full_time" }),
      col({ field: "status", column: "status", label: "Status", type: "enum", options: ["active", "on_leave", "suspended", "terminated", "resigned"], default: "active" }),
      col({ field: "date_joined", column: "date_joined", label: "Date joined", type: "date" }),
      col({ field: "hourly_rate", column: "hourly_rate", label: "Hourly rate", type: "money", min: 0 }),
      col({ field: "monthly_salary", column: "monthly_salary", label: "Monthly salary", type: "money", min: 0 }),
      col({ field: "notes", column: "notes", label: "Notes", type: "text", maxLength: 500 }),
    ],
  },
  {
    key: "staff",
    label: "Staff logins",
    table: "employees",
    labelColumn: "full_name",
    upsertKey: ["full_name"],
    orderBy: "full_name",
    description: "Staff records that carry a login username.",
    columns: [
      col({ field: "full_name", column: "full_name", label: "Full name", type: "string", required: true, upsertKey: true, aliases: NAME_ALIASES, maxLength: 200 }),
      col({ field: "username", column: "username", label: "Login username", type: "string", maxLength: 255 }),
      col({ field: "employee_code", column: "employee_code", label: "Employee code", type: "string", maxLength: 50 }),
      col({ field: "phone", column: "phone", label: "Phone", type: "phone", maxLength: 20 }),
      col({ field: "email", column: "email", label: "E-mail", type: "email", maxLength: 255 }),
      col({ field: "status", column: "status", label: "Status", type: "enum", options: ["active", "on_leave", "suspended", "terminated", "resigned"], default: "active" }),
    ],
  },
  {
    key: "users",
    label: "User accounts",
    table: "users",
    labelColumn: "name",
    upsertKey: ["username"],
    orderBy: "username",
    description: "The staff logins of the tenant. Passwords are never imported.",
    columns: [
      col({ field: "username", column: "username", label: "Username", type: "string", required: true, upsertKey: true, aliases: ["user name", "login", "login id"], maxLength: 255 }),
      col({ field: "name", column: "name", label: "Name", type: "string", aliases: NAME_ALIASES, maxLength: 95 }),
      col({ field: "role", column: "role", label: "Role", type: "enum", options: ["admin", "user"], default: "user" }),
      col({ field: "phone", column: "phone", label: "Phone", type: "phone", maxLength: 20 }),
      col({ field: "email", column: "email", label: "E-mail", type: "email", maxLength: 255 }),
      col({ field: "designation", column: "designation", label: "Designation", type: "string", maxLength: 50 }),
    ],
  },
  {
    key: "discounts",
    label: "Discounts",
    table: "discounts",
    labelColumn: "name",
    upsertKey: ["name"],
    orderBy: "name",
    description: "The discount rules of the tenant.",
    columns: [
      col({ field: "name", column: "name", label: "Discount name", type: "string", required: true, upsertKey: true, aliases: NAME_ALIASES, maxLength: 150 }),
      col({ field: "description", column: "description", label: "Description", type: "text", maxLength: 500 }),
      col({ field: "type", column: "type", label: "Type", type: "enum", options: ["percentage", "fixed", "buy_x_get_y"], default: "percentage" }),
      col({ field: "value", column: "value", label: "Value", type: "number", default: 0 }),
      col({ field: "scope", column: "scope", label: "Scope", type: "enum", options: ["order", "item", "category", "table", "order_type"], default: "order" }),
      col({ field: "application", column: "application", label: "Application", type: "enum", options: ["automatic", "manual"], default: "manual" }),
      col({ field: "min_order_amount", column: "min_order_amount", label: "Minimum order amount", type: "money", min: 0 }),
      col({ field: "max_discount_amount", column: "max_discount_amount", label: "Maximum discount", type: "money", min: 0 }),
      col({ field: "usage_limit", column: "usage_limit", label: "Usage limit", type: "integer", min: 0 }),
      col({ field: "valid_from", column: "valid_from", label: "Valid from", type: "datetime" }),
      col({ field: "valid_to", column: "valid_to", label: "Valid to", type: "datetime" }),
      col({ field: "is_active", column: "is_active", label: "Active", type: "bool", default: true }),
    ],
  },
  {
    key: "coupons",
    label: "Coupons",
    table: "coupons",
    labelColumn: "code",
    upsertKey: ["code"],
    orderBy: "code",
    description: "Promo codes.",
    columns: [
      col({ field: "code", column: "code", label: "Coupon code", type: "string", required: true, upsertKey: true, aliases: ["coupon", "promo code"], maxLength: 64 }),
      col({ field: "description", column: "description", label: "Description", type: "text", maxLength: 255 }),
      col({ field: "type", column: "type", label: "Type", type: "enum", options: ["percentage", "fixed"], default: "percentage" }),
      col({ field: "value", column: "value", label: "Value", type: "number", default: 0 }),
      col({ field: "min_order_amount", column: "min_order_amount", label: "Minimum order amount", type: "money", min: 0 }),
      col({ field: "max_discount_amount", column: "max_discount_amount", label: "Maximum discount", type: "money", min: 0 }),
      col({ field: "usage_limit", column: "usage_limit", label: "Usage limit", type: "integer", min: 0 }),
      col({ field: "valid_from", column: "valid_from", label: "Valid from", type: "datetime" }),
      col({ field: "valid_to", column: "valid_to", label: "Valid to", type: "datetime" }),
      col({ field: "is_stackable", column: "is_stackable", label: "Stackable", type: "bool", default: false }),
      col({ field: "is_active", column: "is_active", label: "Active", type: "bool", default: true }),
    ],
  },
  {
    key: "locations",
    label: "Stock locations",
    table: "locations",
    labelColumn: "name",
    upsertKey: ["name"],
    orderBy: "name",
    description: "Kitchens, bars and warehouses where stock is kept.",
    columns: [
      col({ field: "name", column: "name", label: "Location name", type: "string", required: true, upsertKey: true, aliases: NAME_ALIASES, maxLength: 150 }),
      col({ field: "code", column: "code", label: "Code", type: "string", maxLength: 30 }),
      col({ field: "location_type", column: "location_type", label: "Type", type: "enum", options: ["main_store", "kitchen", "bar", "warehouse", "storage", "other"], default: "main_store" }),
      col({ field: "is_default", column: "is_default", label: "Default location", type: "bool", default: false }),
      col({ field: "is_active", column: "is_active", label: "Active", type: "bool", default: true }),
    ],
  },
  {
    key: "opening_stock",
    label: "Opening stock",
    table: "location_stock",
    labelColumn: "id",
    upsertKey: ["location", "inventory_item"],
    orderBy: "id",
    description: "The stock you start with, per location and ingredient.",
    columns: [
      col({ field: "location", column: "location_id", label: "Location", type: "ref", required: true, upsertKey: true, ref: { entity: "locations", matchColumns: ["name"] }, aliases: ["location name", "warehouse", "store"] }),
      col({ field: "inventory_item", column: "inventory_item_id", label: "Ingredient", type: "ref", required: true, upsertKey: true, ref: { entity: "inventory_items", matchColumns: ["title"] }, aliases: ["item", "item name", "stock item"] }),
      col({ field: "quantity", column: "quantity", label: "Quantity", type: "number", required: true, min: 0 }),
      col({ field: "average_cost", column: "average_cost", label: "Average cost", type: "number", default: 0, min: 0 }),
    ],
  },
  {
    key: "menus",
    label: "Menus",
    table: "menus",
    labelColumn: "name",
    upsertKey: ["name"],
    orderBy: "sort_order",
    description: "Multiple menus (breakfast, lunch, dinner) with time windows.",
    columns: [
      col({ field: "name", column: "name", label: "Menu name", type: "string", required: true, upsertKey: true, aliases: NAME_ALIASES, maxLength: 120 }),
      col({ field: "code", column: "code", label: "Code", type: "string", maxLength: 40 }),
      col({ field: "description", column: "description", label: "Description", type: "text", maxLength: 255 }),
      col({ field: "available_from", column: "available_from", label: "Available from", type: "time" }),
      col({ field: "available_to", column: "available_to", label: "Available to", type: "time" }),
      col({ field: "is_active", column: "is_active", label: "Active", type: "bool", default: true }),
      col({ field: "sort_order", column: "sort_order", label: "Sort order", type: "integer", default: 100 }),
    ],
  },
  {
    key: "kitchen_stations",
    label: "Kitchen stations",
    table: "kitchen_stations",
    labelColumn: "name",
    upsertKey: ["code"],
    orderBy: "sort_order",
    description: "The stations of the kitchen (Grill, Fryer, Tandoor).",
    columns: [
      col({ field: "name", column: "name", label: "Station name", type: "string", required: true, aliases: NAME_ALIASES, maxLength: 120 }),
      col({ field: "code", column: "code", label: "Code", type: "string", required: true, upsertKey: true, maxLength: 30 }),
      col({ field: "description", column: "description", label: "Description", type: "text", maxLength: 255 }),
      col({ field: "color", column: "color", label: "Colour", type: "string", maxLength: 16 }),
      col({ field: "is_bar", column: "is_bar", label: "Bar station", type: "bool", default: false }),
      col({ field: "made_on_send", column: "made_on_send", label: "Made on send", type: "bool", default: false }),
      col({ field: "is_default", column: "is_default", label: "Default station", type: "bool", default: false }),
      col({ field: "is_active", column: "is_active", label: "Active", type: "bool", default: true }),
      col({ field: "sort_order", column: "sort_order", label: "Sort order", type: "integer", default: 100 }),
    ],
  },
  {
    key: "printers",
    label: "Printers",
    table: "printer_configs",
    labelColumn: "name",
    upsertKey: ["name"],
    orderBy: "name",
    description: "The receipt and KOT printers of the tenant.",
    columns: [
      col({ field: "name", column: "name", label: "Printer name", type: "string", required: true, upsertKey: true, aliases: NAME_ALIASES, maxLength: 100 }),
      col({ field: "transport", column: "transport", label: "Transport", type: "enum", options: ["bluetooth", "tcp", "usb"], default: "bluetooth" }),
      col({ field: "address", column: "address", label: "Address", type: "string", required: true, maxLength: 255, aliases: ["mac", "ip", "host", "device address"] }),
      col({ field: "paper_size", column: "paper_size", label: "Paper size (mm)", type: "integer", default: 80 }),
      col({ field: "is_default", column: "is_default", label: "Default printer", type: "bool", default: false }),
      col({ field: "is_kot_printer", column: "is_kot_printer", label: "KOT printer", type: "bool", default: false }),
      col({ field: "auto_cut", column: "auto_cut", label: "Auto cut", type: "bool", default: true }),
    ],
  },
  {
    key: "orders",
    label: "Orders",
    table: "orders",
    labelColumn: "id",
    upsertKey: ["token_no"],
    orderBy: "id",
    readOnly: true,
    dateColumn: "date",
    description: "Historical orders. Importing orders is read-only: they are never modified.",
    columns: [
      col({ field: "date", column: "date", label: "Date", type: "datetime", required: true, aliases: ["order date", "created at", "timestamp"] }),
      col({ field: "token_no", column: "token_no", label: "Token / order number", type: "integer", upsertKey: true, aliases: ["token", "order no", "order number", "bill no"] }),
      col({ field: "delivery_type", column: "delivery_type", label: "Order type", type: "string", maxLength: 90, aliases: ["type", "order type"] }),
      col({ field: "customer_type", column: "customer_type", label: "Customer type", type: "enum", options: ["WALKIN", "CUSTOMER"], default: "WALKIN" }),
      col({ field: "customer", column: "customer_id", label: "Customer", type: "ref", ref: { entity: "customers", matchColumns: ["phone"] }, aliases: ["customer phone", "mobile"] }),
      col({ field: "table", column: "table_id", label: "Table", type: "ref", ref: { entity: "tables", matchColumns: ["table_title"] }, aliases: ["table name", "table no"] }),
      col({ field: "status", column: "status", label: "Status", type: "enum", options: ["created", "completed", "cancelled"], default: "created" }),
      col({ field: "payment_status", column: "payment_status", label: "Payment status", type: "enum", options: ["pending", "paid"], default: "pending" }),
      col({ field: "created_by", column: "created_by", label: "Created by", type: "string", maxLength: 255 }),
    ],
  },
];

/** Entities keyed by their registry key. */
const ENTITY_MAP = new Map(ENTITIES.map((entity) => [entity.key, entity]));

/** The import modes the engine understands. */
const IMPORT_MODES = ["create", "update", "upsert"];

/**
 * Every registered entity.
 * @returns {EntitySpec[]}
 */
function listEntities() {
  return ENTITIES.map((entity) => ({ ...entity, columns: entity.columns.map((c) => ({ ...c })) }));
}

/**
 * The entities that can be imported (orders are read-only).
 * @returns {EntitySpec[]}
 */
function listImportableEntities() {
  return listEntities().filter((entity) => !entity.readOnly);
}

/**
 * Look up an entity by key.
 * @param {string} key
 * @returns {EntitySpec}
 * @throws {AppError} 404 when the entity is unknown
 */
function getEntity(key) {
  const entity = ENTITY_MAP.get(String(key || "").trim().toLowerCase());
  if (!entity) {
    throw AppError.notFound("IMPORT_ENTITY_NOT_FOUND", `Unknown import entity "${key}".`);
  }
  return entity;
}

/**
 * Look up an entity by key without throwing.
 * @param {string} key
 * @returns {EntitySpec|null}
 */
function findEntity(key) {
  return ENTITY_MAP.get(String(key || "").trim().toLowerCase()) || null;
}

/**
 * The column of an entity by field name.
 * @param {EntitySpec} entity
 * @param {string} field
 * @returns {ColumnSpec|null}
 */
function findColumn(entity, field) {
  if (!entity) return null;
  return entity.columns.find((column) => column.field === field) || null;
}

/**
 * The columns of an entity that participate in the business key.
 * @param {EntitySpec} entity
 * @returns {ColumnSpec[]}
 */
function upsertColumns(entity) {
  if (!entity) return [];
  const wanted = new Set(entity.upsertKey || []);
  return entity.columns.filter((column) => wanted.has(column.field));
}

/**
 * A blank template: the header row plus one example row.
 * @param {string} entityKey
 * @returns {{headers: string[], rows: string[][], entity: EntitySpec}}
 */
function buildTemplate(entityKey) {
  const entity = getEntity(entityKey);
  const headers = entity.columns.filter((c) => !c.readOnly).map((c) => c.label);
  const example = entity.columns
    .filter((c) => !c.readOnly)
    .map((column) => templateExample(column));
  return { headers, rows: [example], entity };
}

/**
 * A plausible example value for a column.
 * @param {ColumnSpec} column
 * @returns {string}
 */
function templateExample(column) {
  switch (column.type) {
    case "money":
      return "0.00";
    case "number":
      return "0";
    case "integer":
      return "0";
    case "bool":
      return "true";
    case "date":
      return "YYYY-MM-DD";
    case "datetime":
      return "YYYY-MM-DD HH:MM:SS";
    case "time":
      return "HH:MM";
    case "email":
      return "name@example.com";
    case "phone":
      return "919876543210";
    case "enum":
      return column.options && column.options.length ? column.options[0] : "";
    case "ref":
      return "";
    default:
      return column.required ? "required" : "";
  }
}

/**
 * Normalise a header for comparison: lower case, underscores, trimmed.
 * @param {string} header
 * @returns {string}
 */
function normaliseHeader(header) {
  return String(header === undefined || header === null ? "" : header)
    .trim()
    .toLowerCase()
    .replace(/[\s\-/]+/g, "_")
    .replace(/[^a-z0-9_]/g, "")
    .replace(/_+/g, "_")
    .replace(/^_|_$/g, "");
}

/**
 * Every header name a column answers to.
 * @param {ColumnSpec} column
 * @returns {string[]}
 */
function columnHeaderNames(column) {
  const names = [column.label, column.field, column.column, ...(column.aliases || [])];
  return names.map(normaliseHeader).filter(Boolean);
}

/**
 * Propose a column mapping for an unknown file.
 *
 * Exact matches win, then a normalised match, then a fuzzy match on the
 * similarity of the header and the candidate names.
 *
 * @param {string} entityKey
 * @param {string[]} headers the headers of the uploaded file
 * @returns {{mapping: Object<string,string>, unmapped: string[], confidence: Object<string,number>}}
 *   `mapping` maps a file header to a field of the entity.
 */
function autoMapHeaders(entityKey, headers) {
  const entity = getEntity(entityKey);
  const columns = entity.columns.filter((column) => !column.readOnly);

  const mapping = {};
  const confidence = {};
  const usedFields = new Set();

  const taken = new Set();

  // 1. Exact match on a normalised header.
  for (const header of headers) {
    const target = normaliseHeader(header);
    if (!target) continue;
    const column = columns.find(
      (c) => !usedFields.has(c.field) && columnHeaderNames(c).includes(target)
    );
    if (column) {
      mapping[header] = column.field;
      confidence[header] = 1;
      usedFields.add(column.field);
      taken.add(header);
    }
  }

  // 2. Fuzzy match on the remaining headers.
  for (const header of headers) {
    if (taken.has(header)) continue;
    const target = normaliseHeader(header);
    if (!target) continue;

    let best = null;
    let bestScore = 0;
    for (const column of columns) {
      if (usedFields.has(column.field)) continue;
      let score = 0;
      for (const name of columnHeaderNames(column)) {
        const candidate = similarity(target, name);
        if (candidate > score) score = candidate;
      }
      if (score > bestScore) {
        bestScore = score;
        best = column;
      }
    }

    if (best && bestScore >= 0.6) {
      mapping[header] = best.field;
      confidence[header] = Math.round(bestScore * 100) / 100;
      usedFields.add(best.field);
      taken.add(header);
    }
  }

  const unmapped = headers.filter((header) => !mapping[header]);

  return { mapping, unmapped, confidence };
}

/**
 * The similarity of two normalised strings (0..1).
 * @param {string} a
 * @param {string} b
 * @returns {number}
 */
function similarity(a, b) {
  const left = String(a || "");
  const right = String(b || "");
  if (!left || !right) return 0;
  if (left === right) return 1;
  if (right.includes(left) || left.includes(right)) {
    return 0.9 * (Math.min(left.length, right.length) / Math.max(left.length, right.length));
  }
  return diceCoefficient(left, right);
}

/**
 * The Sørensen–Dice coefficient of two strings, over their bigrams.
 *
 * @param {string} a
 * @param {string} b
 * @returns {number}
 */
function diceCoefficient(a, b) {
  if (a === b) return 1;
  if (a.length < 2 || b.length < 2) return 0;

  const counts = new Map();
  for (let i = 0; i < a.length - 1; i += 1) {
    const gram = a.substr(i, 2);
    counts.set(gram, (counts.get(gram) || 0) + 1);
  }

  let matches = 0;
  for (let i = 0; i < b.length - 1; i += 1) {
    const gram = b.substr(i, 2);
    const count = counts.get(gram) || 0;
    if (count > 0) {
      counts.set(gram, count - 1);
      matches += 1;
    }
  }

  return (2 * matches) / (a.length - 1 + b.length - 1);
}

module.exports = {
  ENTITIES,
  IMPORT_MODES,
  autoMapHeaders,
  buildTemplate,
  columnHeaderNames,
  diceCoefficient,
  findColumn,
  findEntity,
  getEntity,
  listEntities,
  listImportableEntities,
  normaliseHeader,
  similarity,
  upsertColumns,
};
