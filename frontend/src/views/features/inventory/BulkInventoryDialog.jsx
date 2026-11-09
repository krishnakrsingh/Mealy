import React from "react";
import { IconX } from "@tabler/icons-react";
import { iconStroke } from "../../../config/config";

/**
 * Bulk price update / bulk stock adjustment dialog (extracted from
 * `InventoryPage.jsx`).
 *
 * This is a presentational component: every piece of state (bulkRows,
 * bulkPreview, bulkBusy) and every side-effect (preview, apply) stays in the
 * parent and is passed in as props. The parent opens the dialog imperatively
 * via `document.getElementById("modal-bulk-inventory").showModal()` — the
 * `id` must stay unchanged.
 *
 * Props:
 * - bulkMode: "price" | "stock"
 * - bulkRows: [{id, title, cost_price, quantity}]
 * - bulkPreview: preview items or null
 * - bulkBusy: boolean
 * - tp: inventory translation function
 * - onRowChange(index, key): returns the input's onChange handler
 * - onPreview: fetches the stock-adjustment preview
 * - onApply: applies the bulk price/stock update
 * - onClose: resets the parent's bulk state (does not close the dialog:
 *   the original behaviour is intentionally preserved)
 */
export default function BulkInventoryDialog({
  bulkMode,
  bulkRows,
  bulkPreview,
  bulkBusy,
  tp,
  onRowChange,
  onPreview,
  onApply,
  onClose,
}) {
  return (
    <dialog id="modal-bulk-inventory" className="modal modal-bottom sm:modal-middle">
      <div className='modal-box border border-restro-border-green dark:rounded-2xl'>
        <div className='flex justify-between items-center'>
          <h3 className="font-bold text-lg">
            {bulkMode === "price" ? tp('items.bulk_price_update') : tp('items.bulk_stock_adjustment')}
          </h3>
          <button className='text-red-600 p-2 rounded-full bg-restro-bg-gray hover:bg-restro-button-hover' onClick={onClose}>
            <IconX size={18} stroke={iconStroke} />
          </button>
        </div>

        <p className="mt-2 text-sm text-gray-500">{tp('items.preview_ready')}</p>

        <div className="mt-4 max-h-72 overflow-auto">
          <table className="table table-sm w-full">
            <thead>
              <tr>
                <th>{tp('purchase_orders.item')}</th>
                <th>
                  {bulkMode === "price" ? tp('items.new_cost_price') : tp('items.new_quantity')}
                </th>
              </tr>
            </thead>
            <tbody>
              {bulkRows.map((row, index) => (
                <tr key={row.id}>
                  <td>{row.title}</td>
                  <td>
                    <input
                      type="number"
                      min="0"
                      step="0.0001"
                      className='text-sm w-full rounded-lg px-3 py-2 border border-restro-border-green bg-transparent text-restro-text focus:outline-restro-border-green'
                      value={bulkMode === "price" ? row.cost_price : row.quantity}
                      onChange={onRowChange(index, bulkMode === "price" ? "cost_price" : "quantity")}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {bulkPreview ? (
          <div className="mt-4 rounded-xl border border-restro-border-green p-3">
            <p className="mb-2 text-sm font-semibold text-restro-text">{tp('items.preview')}</p>
            <table className="table table-sm w-full">
              <thead>
                <tr>
                  <th>{tp('purchase_orders.item')}</th>
                  <th>{tp('items.current_quantity')}</th>
                  <th>{tp('items.new_quantity')}</th>
                  <th>{tp('items.delta')}</th>
                </tr>
              </thead>
              <tbody>
                {bulkPreview.map((row) => (
                  <tr key={row.id}>
                    <td>{row.title}</td>
                    <td>{row.current_quantity}</td>
                    <td>{row.new_quantity}</td>
                    <td className={row.delta < 0 ? 'text-red-500' : row.delta > 0 ? 'text-green-600' : ''}>
                      {row.delta}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}

        <div className="modal-action">
          {bulkMode === "stock" ? (
            <button
              type="button"
              disabled={bulkBusy}
              onClick={onPreview}
              className='rounded-xl transition active:scale-95 hover:shadow-lg px-4 py-3 text-white border border-restro-border-green bg-restro-card-bg hover:bg-restro-button-hover text-restro-text'
            >
              {tp('items.preview')}
            </button>
          ) : null}
          <button
            type="button"
            disabled={bulkBusy}
            onClick={onApply}
            className='rounded-xl transition active:scale-95 hover:shadow-lg px-4 py-3 text-white border border-restro-border-green bg-restro-green hover:bg-restro-green-button-hover'
          >
            {tp('items.apply')}
          </button>
        </div>
      </div>
    </dialog>
  );
}
