import React from "react";
import { IconX } from "@tabler/icons-react";
import { iconStroke } from "../../../config/config";

/**
 * Add stock movement dialog (extracted from `InventoryPage.jsx`).
 *
 * Presentational only: the parent owns the refs and the stock-movement
 * request, and opens the dialog imperatively via
 * `document.getElementById("modal-add-inventory-stock-movement").showModal()`
 * — the `id` must stay unchanged.
 *
 * Props:
 * - t: translation function
 * - addStockMovementTypeRef: ref for the movement type select
 * - addStockMovementItemIdRef: ref for the hidden item id input
 * - addStockMovementQuantityRef: ref for the quantity input
 * - addStockMovementNoteRef: ref for the note textarea
 * - onConfirm: runs the parent's stock-movement handler
 */
export default function AddStockMovementDialog({
  t,
  addStockMovementTypeRef,
  addStockMovementItemIdRef,
  addStockMovementQuantityRef,
  addStockMovementNoteRef,
  onConfirm,
}) {
  return (
    <dialog id="modal-add-inventory-stock-movement" className="modal modal-bottom sm:modal-middle">
      <div className='modal-box border border-restro-border-green dark:rounded-2xl'>
        <div className='flex justify-between items-center'>
          <h3 className="font-bold text-lg">{t('inventory.modal_add_stock_movement_title')}</h3>
          <button className='text-red-600 p-2 rounded-full hover:bg-restro-button-hover' onClick={() => document.getElementById('modal-add-inventory-stock-movement').close()}><IconX size={18} stroke={iconStroke}/></button>
        </div>

        <div className="mt-4">
          <label htmlFor="movement_type" className="mb-1 block text-gray-500 text-sm">
            {t('inventory.modal_add_stock_movement_type')}
          </label>
          <select
            ref={addStockMovementTypeRef}
            name="movement_type"
            className='text-sm w-full rounded-lg px-4 py-2 border border-restro-border-green dark:bg-black focus:outline-restro-border-green'
            defaultValue="IN"
          >
            <option value="IN">{t('inventory.movement_type_in')}</option>
            <option value="OUT">{t('inventory.movement_type_out')}</option>
            <option value="WASTAGE">{t('inventory.movement_type_wastage')}</option>
          </select>
        </div>

        <div className="mt-4">
          <input type="hidden" ref={addStockMovementItemIdRef} />
          <label htmlFor="add_quantity" className="mb-1 block text-gray-500 text-sm">{t('inventory.form_add_stock_qty_label')}</label>
          <input
            ref={addStockMovementQuantityRef}
            type="number"
            name="add_quantity"
            className='text-sm w-full rounded-lg px-4 py-2 border border-restro-border-green dark:bg-black focus:outline-restro-border-green'
            placeholder={t('inventory.form_add_stock_qty_placeholder')}
          />
        </div>

        <div className="mt-4">
          <label htmlFor="add_notes" className="mb-1 block text-gray-500 text-sm">{t('inventory.form_add_stock_notes_label')}</label>
          <textarea
            ref={addStockMovementNoteRef}
            name="add_notes"
            rows={4}
            className='text-sm w-full rounded-lg px-4 py-2 border border-restro-border-green dark:bg-black focus:outline-restro-border-green resize-none'
            placeholder={t('inventory.form_add_stock_notes_placeholder')}
          />
        </div>

        <div className="modal-action w-full">
          <form method="dialog" className="w-full">
            <button
              type="button"
              onClick={onConfirm}
              className='rounded-xl transition active:scale-95 hover:shadow-lg px-4 py-3 text-white w-full border border-restro-border-green bg-restro-green hover:bg-restro-green-button-hover'
            >
              {t('inventory.form_save_button')}
            </button>
          </form>
        </div>
      </div>
    </dialog>
  );
}
