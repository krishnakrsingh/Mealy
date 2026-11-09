import React from "react";
import { IconX } from "@tabler/icons-react";
import { iconStroke } from "../../../config/config";

/**
 * Update inventory item dialog (extracted from `InventoryPage.jsx`).
 *
 * Presentational only: the parent owns the refs, the selected item id, and
 * the update request, and opens the dialog imperatively via
 * `document.getElementById("modal-update-inventory-item").showModal()` — the
 * `id` must stay unchanged.
 *
 * Props:
 * - t: translation function
 * - updateTitleRef: ref for the title input
 * - updateQuantityRef: ref for the quantity input
 * - updateUnitRef: ref for the unit select
 * - updateMinQuantityThresholdRef: ref for the min quantity threshold input
 * - onConfirm: runs the parent's update handler
 */
export default function UpdateInventoryItemDialog({
  t,
  updateTitleRef,
  updateQuantityRef,
  updateUnitRef,
  updateMinQuantityThresholdRef,
  onConfirm,
}) {
  return (
    <dialog id="modal-update-inventory-item" className="modal modal-bottom sm:modal-middle">
      <div className='modal-box border border-restro-border-green dark:rounded-2xl'>
        <div className='flex justify-between items-center'>
          <h3 className="font-bold text-lg">{t('inventory.modal_update_title')}</h3>
          <button className='text-red-600 p-2 rounded-full bg-restro-bg-gray hover:bg-restro-button-hover' onClick={() => document.getElementById('modal-update-inventory-item').close()}><IconX size={18} stroke={iconStroke}/></button>
        </div>

        {/* Title */}
        <div className="mt-4">
          <label htmlFor="item_title" className="mb-1 block text-gray-500 text-sm">{t('inventory.form_update_item_name_label')}</label>
          <input ref={updateTitleRef} type="text" className='text-sm w-full rounded-lg px-4 py-2 border border-restro-border-green dark:bg-black focus:outline-restro-border-green' placeholder={t('inventory.form_item_name_placeholder')} />
        </div>

        <div className="mt-4 flex items-end gap-4">
          <div className="flex-1">
            <label htmlFor="item_unit" className="mb-1 block text-gray-500 text-sm">{t('inventory.form_update_unit_label')}</label>
            <select ref={updateUnitRef} disabled className='disabled:cursor-not-allowed text-sm w-full border rounded-lg px-4 py-2 border-restro-border-green dark:bg-black focus:outline-restro-border-green'>
              <option value="pc">{t('inventory.form_item_unit_pc')}</option>
              <option value="kg">{t('inventory.form_item_unit_kg')}</option>
              <option value="g">{t('inventory.form_item_unit_g')}</option>
              <option value="l">{t('inventory.form_item_unit_l')}</option>
              <option value="ml">{t('inventory.form_item_unit_ml')}</option>
            </select>
          </div>
        </div>

        {/* Current Qty and Min Qty */}
        <div className="mt-4 flex items-center gap-4">
          <div className="flex-1">
            <label htmlFor="item_qty" className="mb-1 block text-gray-500 text-sm">{t('inventory.form_update_qty_label')}</label>
            <input ref={updateQuantityRef} type="number" disabled className='text-sm w-full rounded-lg px-4 py-2 border border-restro-border-green dark:bg-black focus:outline-restro-border-green' placeholder={t('inventory.form_update_qty_placeholder')} />
          </div>
          <div className="flex-1">
            <label htmlFor="low_stock_qty" className="mb-1 block text-gray-500 text-sm">{t('inventory.form_update_min_qty_label')}</label>
            <input ref={updateMinQuantityThresholdRef} type="number" className='text-sm w-full rounded-lg px-4 py-2 border border-restro-border-green dark:bg-black focus:outline-restro-border-green' placeholder={t('inventory.form_update_min_qty_placeholder')} />
          </div>
        </div>

        {/* Actions */}
        <div className="modal-action w-full">
          <form method="dialog" className="w-full">
            <button
              type="button"
              onClick={() => {
                onConfirm()
              }}
              className='flex w-full justify-center rounded-xl transition active:scale-95 hover:shadow-lg px-4 py-3 text-white border border-restro-border-green bg-restro-green hover:bg-restro-green-button-hover'>{t('inventory.form_save_button')}</button>
          </form>
        </div>
      </div>
    </dialog>
  );
}
