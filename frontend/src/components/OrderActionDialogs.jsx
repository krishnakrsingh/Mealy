import React from "react";
import { IconExternalLink, IconStars, IconX } from "@tabler/icons-react";
import { iconStroke } from "../config/config";
import { PAYMENT_ICONS } from "../config/payment_icons";

/**
 * Action dialogs used by OrdersPage (status update, cancel, complete,
 * pay-and-complete summary, and feedback QR modal).
 */
export default function OrderActionDialogs({
  t,
  currency,
  state,
  setState,
  paymentTypes,
  printReceiptRef,
  btnCancelOrder,
  btnCompleteOrder,
  btnPayAndComplete,
  btnOpenFeedbackLink,
}) {
  return (
    <>
      <dialog id="modal-order-item-status-update" className="modal">
        <div className="modal-box border border-mealy-border-green rounded-2xl">
          <h3 className="font-bold text-lg">{t("orders.success")}</h3>
          <p className="py-4">{t("orders.order_item_status_success")}</p>
          <div className="modal-action">
            <form method="dialog">
              <button className="btn transition active:scale-95 hover:shadow-lg px-4 py-3 border border-mealy-border-green rounded-xl dark:hover:border-mealy-gray">
                {t("orders.close")}
              </button>
            </form>
          </div>
        </div>
      </dialog>

      <dialog id="modal-order-cancel" className="modal">
        <div className="modal-box border border-mealy-border-green rounded-2xl">
          <h3 className="font-bold text-lg">{t("orders.alert")}</h3>
          <p className="py-4">{t("orders.cancel_order_alert")}</p>
          <div className="modal-action">
            <form method="dialog">
              <button className="btn transition active:scale-95 hover:shadow-lg px-4 py-3 border border-mealy-border-green rounded-xl bg-mealy-gray hover:bg-mealy-button-hover">
                {t("orders.dismiss")}
              </button>
              <button
                onClick={() => btnCancelOrder()}
                className="ml-2 btn bg-mealy-red text-white hover:bg-red-500 transition active:scale-95 px-4 py-3 rounded-xl border-mealy-red hover:border-red-600"
              >
                {t("orders.confirm")}
              </button>
            </form>
          </div>
        </div>
      </dialog>

      <dialog id="modal-order-complete" className="modal">
        <div className="modal-box border border-mealy-border-green rounded-2xl">
          <h3 className="font-bold text-lg">{t("orders.alert")}</h3>
          <p className="py-4">{t("orders.complete_order_alert")}</p>
          <div className="modal-action">
            <form method="dialog">
              <button className="btn border-mealy-gray bg-mealy-gray rounded-xl hover:bg-mealy-button-hover">
                {t("orders.dismiss")}
              </button>
              <button
                onClick={() => btnCompleteOrder()}
                className="ml-2 btn bg-mealy-green border-mealy-green-light hover:bg-mealy-green-button-hover rounded-xl"
              >
                {t("orders.confirm")}
              </button>
            </form>
          </div>
        </div>
      </dialog>

      <dialog id="modal-order-summary-complete" className="modal">
        <div className="modal-box border border-mealy-border-green rounded-2xl">
          <div className="flex items-center justify-between">
            <h3 className="font-bold text-lg">{t("orders.pay_complete_order")}</h3>
            <form method="dialog">
              <button className="btn btn-sm btn-circle text-mealy-red border-none transition active:scale-95 hover:bg-mealy-gray">
                <IconX size={18} stroke={iconStroke} />
              </button>
            </form>
          </div>

          <div className="my-6">
            <div className="my-8 space-y-4 px-1">
              {[
                { label: t("orders.items_net_total"), value: state.summaryNetTotal },
                { label: t("orders.tax_total"), value: state.summaryTaxTotal, prefix: "+" },
                { label: t("orders.service_charge_total"), value: state.summaryServiceChargeTotal, prefix: "+" },
              ].map(({ label, value, prefix = "" }, index) => (
                <div key={index} className="flex items-center justify-between text-mealy-text">
                  <p>{label}</p>
                  <p className="text-lg">
                    {prefix}
                    {currency}
                    {value.toFixed(2)}
                  </p>
                </div>
              ))}

              <div className="flex items-center justify-between border-t border-gray-300 dark:border-mealy-bg-gray pt-2 mt-2">
                <p className="text-xl font-medium">{t("orders.payable_total")}</p>
                <p className="text-xl font-bold text-mealy-green">
                  {currency}
                  {state.summaryTotal.toFixed(2)}
                </p>
              </div>
            </div>

            <label htmlFor="print_receipt" className="mt-4 w-full flex justify-end items-center gap-2">
              <input
                type="checkbox"
                className="checkbox rounded-lg"
                id="print_receipt"
                ref={printReceiptRef}
              />{" "}
              {t("orders.print_receipt_option")}
            </label>
          </div>

          <div className="grid grid-cols-3 gap-2">
            {paymentTypes.map((paymentType, i) => {
              const uniqueId = `icon-${paymentType?.id}`;
              return (
                <label key={i}>
                  <input
                    checked={state?.selectedPaymentType == paymentType?.id}
                    onChange={(e) =>
                      setState({
                        ...state,
                        selectedPaymentType: e.target.value,
                      })
                    }
                    type="radio"
                    name="payment_type"
                    id={uniqueId}
                    value={paymentType?.id}
                    className="peer hidden"
                  />
                  <label
                    htmlFor={uniqueId}
                    className="border dark:border-mealy-gray rounded-2xl flex items-center justify-center gap-1 flex-col px-4 py-3 peer-checked:border-mealy-green peer-checked:text-mealy-green peer-checked:font-bold cursor-pointer transition"
                  >
                    {paymentType?.icon ? <div>{PAYMENT_ICONS[paymentType?.icon]}</div> : null}
                    <p className="text-xs">{paymentType.title}</p>
                  </label>
                </label>
              );
            })}
          </div>

          <div className="modal-action">
            <button
              onClick={() => btnPayAndComplete()}
              className="w-full rounded-xl transition active:scale-95 hover:shadow-lg px-4 py-3 bg-mealy-green hover:bg-mealy-green-button-hover"
            >
              {t("orders.pay_complete_order")}
            </button>
          </div>
        </div>
      </dialog>

      <dialog id="modal-collect-feedback" className="modal">
        <div className="modal-box border border-mealy-border-green rounded-2xl">
          <div className="mx-auto w-16 h-16 flex items-center justify-center rounded-full bg-mealy-gray">
            <IconStars stroke={iconStroke} />
          </div>
          <h3 className="mt-4 font-bold text-lg text-center">{t("orders.collect_feedback")}</h3>

          <div className="absolute top-6 right-6">
            <form method="dialog">
              <button className="btn btn-sm btn-circle border-none transition active:scale-95 text-mealy-red hover:bg-mealy-button-hover">
                <IconX stroke={iconStroke} size={18} />
              </button>
            </form>
          </div>

          <div className="my-4">
            <img
              src={state.feedbackQRCode}
              alt={t("orders.feedback_qr_img_alt")}
              className="w-52 h-52 mx-auto border rounded-lg"
            />
          </div>

          <p className="text-center italic mb-10">
            {String(t("orders.feedback_message"))
              .replace(/<br\s*\/?>/gi, " ")
              .replace(/<[^>]*>/g, "")}
          </p>

          <div className="flex items-center gap-2 text-sm">
            <div className="flex-1 border-b border-mealy-gray"></div>
            <div className="w-12 h-12 flex items-center justify-center rounded-full bg-mealy-gray">
              OR
            </div>
            <div className="flex-1 border-b border-mealy-gray"></div>
          </div>

          <div className="modal-action justify-center">
            <form method="dialog">
              <button
                onClick={() => btnOpenFeedbackLink()}
                className="btn ml-2 transition active:scale-95 hover:shadow-lg px-4 py-3 border bg-mealy-green hover:bg-mealy-green-button-hover text-white rounded-xl"
              >
                {t("orders.open_in_new_tab")} <IconExternalLink stroke={iconStroke} />
              </button>
            </form>
          </div>
        </div>
      </dialog>
    </>
  );
}
