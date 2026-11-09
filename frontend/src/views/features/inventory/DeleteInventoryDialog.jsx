import React from "react";

/**
 * Delete inventory item confirmation dialog (extracted from
 * `InventoryPage.jsx`).
 *
 * Presentational only: the parent owns `selectedDeletItem` and the actual
 * delete request, and opens the dialog imperatively via
 * `document.getElementById("modal-delete-inventory-item").showModal()` — the
 * `id` must stay unchanged.
 *
 * Props:
 * - t: translation function
 * - onConfirm: runs the parent's delete handler
 */
export default function DeleteInventoryDialog({ t, onConfirm }) {
  return (
    <dialog id="modal-delete-inventory-item" className="modal">
      <div className='modal-box border border-restro-border-green dark:rounded-2xl'>
        <h3 className="font-bold text-lg">{t('inventory.modal_delete_title')}</h3>
        <p className="py-4">
          {t('inventory.modal_delete_confirm')}
        </p>
        <div className="modal-action">
          <form method="dialog">
            <button className='btn transition active:scale-95 hover:shadow-lg px-4 py-3 flex-1 items-center justify-center align-center rounded-xl border border-restro-border-green bg-restro-card-bg hover:bg-restro-button-hover text-restro-text'>{t('inventory.modal_delete_cancel')}</button>
            <button
              onClick={onConfirm}
              className="ml-2 rounded-lg btn hover:bg-red-700 bg-red-600 text-white"
            >
              {t('inventory.modal_delete_confirm_button')}
            </button>
          </form>
        </div>
      </div>
    </dialog>
  );
}
