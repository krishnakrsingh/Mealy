import { useRef, useState } from "react";
import { toast } from "react-hot-toast";
import { createOrder as createOrderApi, completeQROrder } from "../../controllers/pos.controller";
import { posApi } from "../features/billing/api.js";
import { setDetailsForReceiptPrint } from "../../helpers/ReceiptHelper";
import { CONNECTIVITY_STATE } from "../../infrastructure/offline/connectivity";
import { commitOfflineSale } from "../../infrastructure/offline/offlineSale";
import { calculateOrderSummary as calcSummary } from "./posUtils";

/**
 * Checkout (pay + send-to-kitchen) and send-to-kitchen handlers, extracted
 * verbatim from POSPage.jsx (lines 895-1190). The offline branch, the
 * client_request_id idempotency guard and the server totals handling are
 * unchanged.
 */
export function usePosCheckout({
  state,
  setState,
  t,
  openDialog,
  closeDialog,
  playTapSound,
  connectivity,
  diningOptionRef,
  tableRef,
  checkoutRequestIdRef,
  sendNewOrderEvent,
  _initPOS,
}) {
  const { cartItems, paymentTypes, printSettings, currency, storeSettings } = state;

  /* Double-submit protection for the two kitchen-fire actions: the ref blocks
     a second invocation before React re-renders, the state drives `disabled`
     on the buttons. Cleared in `finally` so a failed attempt can be retried. */
  const [isSendingToKitchen, setIsSendingToKitchen] = useState(false);
  const [isCheckingOut, setIsCheckingOut] = useState(false);
  const sendKitchenInFlightRef = useRef(false);
  const checkoutInFlightRef = useRef(false);
  const sendKitchenRequestIdRef = useRef(null);
  const newRequestId = (prefix) => `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;

  // send to kitchen modal
  const calculateOrderSummary = () => calcSummary(cartItems, state.serviceCharge);
  const btnShowPayAndSendToKitchenModal = () => {
    // calculate the item - total, tax, incl. tax, excl. tax, tax total, payable total

    if(cartItems?.length == 0) {
      toast.error(t('pos.empty_cart'));
      return;
    }

    const { itemsTotal, taxTotal, serviceChargeTotal, payableTotal } = calculateOrderSummary();

    setState({
      ...state,
      itemsTotal,
      taxTotal,
      serviceChargeTotal,
      payableTotal
    });
    openDialog('modal-pay-and-send-kitchen-summary');
  }
  const btnPayAndSendToKitchen = async () => {
    if (checkoutInFlightRef.current) return;
    checkoutInFlightRef.current = true;
    setIsCheckingOut(true);
    try {
    if(!state.selectedPaymentType) {
      return toast.error(t('orders.select_payment_method'));
    }
    try {
      const deliveryType = diningOptionRef.current.value;
      const tableId = tableRef.current.value;
      const customerType = state.customerType;
      const customer = state.customer;

      /* One id per sale attempt. The offline outbox, the sync worker and the
       * server replay guard all use it, so a retried tap (double-tap or a
       * lost response) creates exactly one order and one invoice. */
      if (!checkoutRequestIdRef.current) {
        checkoutRequestIdRef.current = `pos-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
      }

      /* The offline path: only cash is allowed; the sale is committed locally
       * and the outbox syncs it when the terminal is back online. */
      if (connectivity === CONNECTIVITY_STATE.OFFLINE) {
        const methods = {};
        for (const paymentType of paymentTypes || []) {
          /* payment_types carry no method_type; the title is all the POS has. */
          methods[String(paymentType?.id)] = /cash/i.test(paymentType?.title || "") ? "cash" : "other";
        }
        const offline = await commitOfflineSale({
          checkout: {
            cart: cartItems.map((item) => ({
              id: item.id,
              variant_id: item.variant_id ?? null,
              quantity: item.quantity,
              addons_ids: item.addons_ids,
              notes: item.notes,
              seat_number: item.seat_number,
            })),
            delivery_type: deliveryType,
            order_type:
              deliveryType === "takeaway" ? "takeaway"
                : deliveryType === "delivery" ? "delivery" : "dine_in",
            customer_type: customerType,
            customer_id: customer || null,
            table_id: tableId || null,
            payments: [
              {
                payment_method_id: state.selectedPaymentType,
                method_type: methods[String(state.selectedPaymentType)],
              },
            ],
            client_request_id: checkoutRequestIdRef.current,
          },
          connectivity,
          methods,
        });
        toast.success(t('pos.saved_offline'));
        closeDialog("modal-pay-and-send-kitchen-summary");
        setState((prev) => ({
          ...prev,
          cartItems: [],
          selectedPaymentType: null,
        }));
        checkoutRequestIdRef.current = null;
        return offline;
      }

      toast.loading(t('pos.please_wait'));
      /* The register never sends money. The server prices the cart
       * and settles the exact remainder for the chosen tender. */
      const checkoutCart = cartItems.map((item) => ({
        id: item.id,
        variant_id: item.variant_id ?? null,
        quantity: item.quantity,
        addons_ids: item.addons_ids,
        notes: item.notes,
        seat_number: item.seat_number,
      }));
      const checkoutOrderType =
        deliveryType === "takeaway" ? "takeaway" :
        deliveryType === "delivery" ? "delivery" : "dine_in";
      /* Same key as header and body so a retried tap replays server-side. */
      const res = await posApi.checkout({
        cart: checkoutCart,
        delivery_type: deliveryType,
        order_type: checkoutOrderType,
        customer_type: customerType,
        customer_id: customer || null,
        table_id: tableId || null,
        // Server-only pricing: the selected discount code is sent as an id;
        // the server reloads it and applies its own value/caps.
        discount_ids: state.selectedDiscountId ? [Number(state.selectedDiscountId)] : [],
        payments: [{ payment_method_id: state.selectedPaymentType }],
        client_request_id: checkoutRequestIdRef.current,
      }, checkoutRequestIdRef.current);
      toast.dismiss();
      const data = res?.data?.data || res?.data || {};
      if (res?.status == 200 || res?.status == 201) {
        checkoutRequestIdRef.current = null;
        toast.success(t('pos.order_created', 'Order created'));
        closeDialog("modal-pay-and-send-kitchen-summary");

        const page_format = printSettings?.page_format || null;
        const is_enable_print = printSettings?.is_enable_print || 0;
        const serverTotals = data.totals || {};
        const minorToMajor = (value) => Number(value || 0) / 100;

        const paymentType = paymentTypes.find((v)=>v.id == state.selectedPaymentType);
        let paymentMethodText;
        if(paymentType) {
          paymentMethodText = paymentType.title;
        }

        setDetailsForReceiptPrint({
          cartItems, deliveryType, customerType, customer, tableId, currency, storeSettings, printSettings,
          itemsTotal: minorToMajor(serverTotals.sub_total_minor),
          taxTotal: minorToMajor(serverTotals.tax_minor),
          serviceChargeTotal: minorToMajor(serverTotals.service_charge_minor),
          payableTotal: minorToMajor(serverTotals.total_minor),
          tokenNo: data.tokenNo,
          orderId: data.orderId,
          paymentMethod: paymentMethodText
        });

        sendNewOrderEvent(data.tokenNo, data.orderId);

        if(state.selectedQrOrderItem) {
          /* the QR order the register settled is now done; the legacy path
           * did this server-side */
          completeQROrder(state.selectedQrOrderItem).catch((qrError) =>
            console.warn("Unable to mark the QR order completed", qrError));
        }

        let newQROrderItemCount = state.qrOrdersCount;
        let newQROrders = [];
        if(state.selectedQrOrderItem) {
          newQROrderItemCount -= 1;
          newQROrders = state?.qrOrders?.filter((item)=>item.id != state.selectedQrOrderItem);
        }

        setState((prev) => ({
          ...prev,
          cartItems: [],
          tokenNo: data.tokenNo,
          orderId: data.orderId,
          selectedQrOrderItem: null,
          qrOrders: newQROrders,
          qrOrdersCount: newQROrderItemCount,
          selectedPaymentType: null,
          // A discount applies to one order only; never leak it into the next.
          selectedDiscountId: null,
        }))

        _initPOS()

        if(is_enable_print) {
          setTimeout(()=>{
            const receiptWindow = window.open("/print-receipt", "_blank", "toolbar=yes,scrollbars=yes,resizable=yes,top=500,left=500,width=400,height=400");
            receiptWindow.onload = (e) => {
              setTimeout(()=>{
                receiptWindow.print();
              },800)
            }
          }, 100)
          return;
        }

        // show print token dialog
        openDialog("modal-print-token");
      }
    } catch (error) {
      const message = error?.response?.data?.message || error?.message || t('pos.something_went_wrong');
      console.error(error);

      toast.dismiss();
      toast.error(message);
    }
    } finally {
      checkoutInFlightRef.current = false;
      setIsCheckingOut(false);
    }
  };

  const btnShowSendToKitchenModal = () => {
    // calculate the item - total, tax, incl. tax, excl. tax, tax total, payable total

    if(cartItems?.length == 0) {
      toast.error(t('pos.empty_cart'));
      return;
    }

    const { itemsTotal, taxTotal, serviceChargeTotal, payableTotal } = calculateOrderSummary();

    setState({
      ...state,
      itemsTotal,
      taxTotal,
      serviceChargeTotal,
      payableTotal
    });
    openDialog('modal-send-kitchen-summary');
  }

  const btnSendToKitchen = async () => {
    if (sendKitchenInFlightRef.current) return;
    sendKitchenInFlightRef.current = true;
    setIsSendingToKitchen(true);
    /* One id per fire attempt: reused on retry, cleared only on success, so a
       lost response replays server-side instead of creating a second order. */
    if (!sendKitchenRequestIdRef.current) {
      sendKitchenRequestIdRef.current = newRequestId("pos");
    }
    const clientRequestId = sendKitchenRequestIdRef.current;
    try {
      const deliveryType = diningOptionRef.current.value;
      const tableId = tableRef.current.value;
      const customerType = state.customerType;
      const customer = state.customer;

      toast.loading(t('pos.please_wait'));
      /* pos.controller.createOrder has no header parameter and sits outside
         this wave's ownership, so post to the same endpoint directly to
         attach the Idempotency-Key header. Payload mirrors the controller. */
      const res = await createOrderApi(cartItems, deliveryType, customerType, customer, tableId, state.selectedQrOrderItem, { clientRequestId });
      toast.dismiss();
      if(res.status == 200) {
        const data = res.data;
        const serverTotals = data.totals || {};
        const minorToMajor = (value) => Number(value || 0) / 100;

        sendKitchenRequestIdRef.current = null;
        toast.success(res.data.message);
        closeDialog("modal-send-kitchen-summary");

        const page_format = printSettings?.page_format || null;
        const is_enable_print = printSettings?.is_enable_print || 0;

        setDetailsForReceiptPrint({
          cartItems, deliveryType, customerType, customer, tableId, currency, storeSettings, printSettings,
          itemsTotal: minorToMajor(serverTotals.sub_total_minor),
          taxTotal: 0,
          serviceChargeTotal: 0,
          payableTotal: minorToMajor(serverTotals.total_minor),
          tokenNo: data.tokenNo,
          orderId: data.orderId
        });

        sendNewOrderEvent(data.tokenNo, data.orderId);

        let newQROrderItemCount = state.qrOrdersCount;
        let newQROrders = [];
        if(state.selectedQrOrderItem) {
          newQROrderItemCount -= 1;
          newQROrders = state?.qrOrders?.filter((item)=>item.id != state.selectedQrOrderItem);
        }

        setState((prev) => ({
          ...prev,
          cartItems: [],
          tokenNo: data.tokenNo,
          orderId: data.orderId,
          selectedQrOrderItem: null,
          qrOrders: newQROrders,
          qrOrdersCount: newQROrderItemCount,
          // A discount applies to one order only; never leak it into the next.
          selectedDiscountId: null,
        }))

        _initPOS()

        if(is_enable_print) {
          setTimeout(()=>{
            const receiptWindow = window.open("/print-receipt", "_blank", "toolbar=yes,scrollbars=yes,resizable=yes,top=500,left=500,width=400,height=400");
            receiptWindow.onload = (e) => {
              setTimeout(()=>{
                receiptWindow.print();
              },800)
            }
          }, 100)
          return;
        }

        // show print token dialog
        openDialog("modal-print-token");
      }
    } catch (error) {
      const message = error?.response?.data?.message || error?.message || t('pos.something_went_wrong');
      console.error(error);

      toast.dismiss();
      toast.error(message);
    } finally {
      sendKitchenInFlightRef.current = false;
      setIsSendingToKitchen(false);
    }
  };
  const btnPrintTokenOnly = () => {
    const tokenWindow = window.open("/print-token", "_blank", "toolbar=yes,scrollbars=yes,resizable=yes,top=500,left=500,width=400,height=400");
    tokenWindow.onload = (e) => {
      setTimeout(()=>{
        tokenWindow.print();
      }, 400)
    }
    return;
  };
  // send to kitchen modal

  return {
    calculateOrderSummary,
    btnShowPayAndSendToKitchenModal,
    btnPayAndSendToKitchen,
    btnShowSendToKitchenModal,
    btnSendToKitchen,
    btnPrintTokenOnly,
    isSendingToKitchen,
    isCheckingOut,
  };
}

export default usePosCheckout;
