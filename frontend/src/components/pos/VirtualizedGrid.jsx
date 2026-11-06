import React from "react";
import VirtualTable from "../ui/VirtualTable";

/**
 * A windowed data grid (the POS-flavoured alias of the shared `VirtualTable`).
 *
 * The order, invoice and customer lists hold thousands of rows, so only the
 * rows that are inside the viewport are rendered. The grid is one tab stop
 * with a roving tabindex; the arrows / PageUp / PageDown / Home / End move the
 * focused row and `Enter` activates it. See `src/components/ui/VirtualTable.jsx`
 * for the implementation.
 *
 * ```jsx
 * <VirtualizedGrid
 *   rows={orders}
 *   columns={[{ key: "id", header: "Order" }]}
 *   height={480}
 *   onRowActivate={(row) => openOrder(row)}
 * />
 * ```
 */
export default function VirtualizedGrid(props) {
  return <VirtualTable ariaLabel="Data grid" {...props} />;
}

export { firstVisibleRow, visibleWindow, nextRowIndex } from "../ui/VirtualTable";
