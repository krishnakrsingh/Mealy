import React, { useContext, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next';
import Page from "../components/Page";
import { initPOS, getQROrdersCount } from "../controllers/pos.controller";
import { CURRENCIES } from '../config/currencies.config';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { setMenuUpdatedHandler } from "../contexts/SocketContext";
import { SocketContext } from "../contexts/SocketContext";
import { initSocket } from '../utils/socket';
import { getUserDetailsInLocalStorage } from '../helpers/UserDetails';
import useBrandPaletteVars from '../components/pos/brandPalette';
import { CONNECTIVITY_STATE } from "../infrastructure/offline/connectivity";
import { subscribe, start as startSync, stop as stopSync } from "../infrastructure/offline/syncService";
import { useChannelsTranslation } from '../i18n/features/channels';
import { usePosDialogs } from "./pos/usePosDialogs";
import { usePosCart } from "./pos/usePosCart";
import { usePosDrafts } from "./pos/usePosDrafts";
import { usePosQrOrders } from "./pos/usePosQrOrders";
import { usePosCustomers } from "./pos/usePosCustomers";
import { usePosCheckout } from "./pos/usePosCheckout";
import { ChannelsHeader, PosChannelScreens, useGoToMode } from "./pos/PosChannels";
import { PosRegisterView } from "./pos/PosRegisterView";
import { PosDialogsCore } from "./pos/PosDialogsCore";
import { PosDialogsCheckout } from "./pos/PosDialogsCheckout";

/**
 * POS register orchestrator (ARC-02).
 *
 * This file owns the POS state object, the init/socket wiring, the dialog
 * refs and the composition of the extracted pieces: the cart/draft/QR/
 * customer/checkout handlers (pos/usePos*.js), the register screen
 * (pos/PosRegisterView.jsx), the channel screens (pos/PosChannels.jsx)
 * and the dialogs (pos/PosDialogsCore.jsx, pos/PosDialogsCheckout.jsx).
 */
export default function POSPage() {
  const { t } = useTranslation();
  const { t: tChannels } = useChannelsTranslation();
  const user = getUserDetailsInLocalStorage();
  const { socket, isSocketConnected } = useContext(SocketContext);
  const navigate = useNavigate();
  const diningOptionRef = useRef();
  const tableRef = useRef();
  const checkoutRequestIdRef = useRef(null);
  const menuUpdatedRef = useRef(_initPOS);
  menuUpdatedRef.current = _initPOS;

  useEffect(() => {
    setMenuUpdatedHandler(() => menuUpdatedRef.current());
    return () => setMenuUpdatedHandler(null);
  }, []);
  const [searchParams, setSearchParams] = useSearchParams();

  const mode = searchParams.get('mode') || 'register';
  const { openDialog, closeDialog, dialogProps } = usePosDialogs();
  const menuId = searchParams.get('menu');

  const dialogNotesIndexRef = useRef();
  const dialogNotesTextRef = useRef();
  const categoryFilterDropdownRef = useRef(null);
  const draftTitleRef = useRef(null);
  const searchCustomerRef = useRef(null);

  const tapSound = new Audio("/tap.mp3");

  const [state, setState] = useState({
    view: "detailed",
    categories: [],
    menuItems: [],
    paymentTypes: [],
    printSettings: null,
    storeSettings: null,
    storeTables: [],
    serviceCharge: null,
    currency: "",
    isLoading: true,
    cartItems: [],
    customerType: "WALKIN",
    customer: null,
    addCustomerDefaultValue: null,
    searchQuery: "",
    selectedCategory: "all",
    selectedItemId: null,
    drafts: [],
    itemsTotal: 0,
    taxTotal: 0,
    serviceChargeTotal: 0,
    payableTotal: 0,
    orderId: null,
    tokenNo: null,
    qrOrdersCount: 0,
    qrOrders: [],
    selectedQrOrderItem: null,
    selectedPaymentType: null,
    activeMenuId: null,
    keypadIndex: null,
    bundles: [],
    bundleSelections: {},
  });

  const { isLoading } = state;

  useEffect(() => {
    _initPOS();
    _initSocket();
    startSync();
    return () => stopSync();
  }, []);

  const [connectivity, setConnectivity] = useState(CONNECTIVITY_STATE.ONLINE);
  useEffect(() => subscribe((snapshot) => setConnectivity(snapshot.connectivity)), []);

  useBrandPaletteVars();

  const sendNewOrderEvent = (tokenNo, orderId) => {
    if (isSocketConnected) {
      socket.emit('new_order_backend', {tokenNo, orderId}, user.tenant_id);
    } else {
      initSocket();
      socket.emit('new_order_backend', {tokenNo, orderId}, user.tenant_id);
    }
  }

  const playTapSound = () => {
    tapSound.play();
  }

  async function _initPOS() {
    try {
      const res = await initPOS();
      let totalQROrders = 0;

      if(res.status == 200) {
        const data = res.data;

        const currency = CURRENCIES.find((c)=>c.cc==data?.storeSettings?.currency);

        try {
          totalQROrders = await _getQROrdersCount();
        } catch (error) {
          console.error(error);
        }

        const savedView = sessionStorage.getItem('view') || 'detailed';

        setState((prev) => ({
          ...prev,
          view:savedView,
          categories: data.categories,
          menuItems: data.menuItems,
          paymentTypes: data.paymentTypes,
          printSettings: data.printSettings,
          storeSettings: data.storeSettings,
          storeTables: data.storeTables,
          serviceCharge:data.serviceCharge,
          currency: currency?.symbol || "",
          qrOrdersCount: totalQROrders || 0,
          isLoading: false,
        }));
      }
    } catch (error) {
      console.error(error);
    }
  }

  const _getQROrdersCount = async () => {
    try {
      const res = await getQROrdersCount();
      if(res.status == 200) {
        const data = res.data;

        return data?.totalQROrders || 0;
      }
    } catch (error) {
      console.error(error);
      throw error;
    }
  }
  const _initSocket = () => {
    if(isSocketConnected) {
      socket.emit("authenticate", user.tenant_id);
      socket.on('new_qrorder', async (payload)=>{
        try {
          const totalQROrders = await _getQROrdersCount();

          setState((prevState)=>({
            ...prevState,
            qrOrdersCount: totalQROrders || 0
          }))
        } catch (error) {
          console.error(error);
        }
      })
    } else {
      initSocket();
      socket.emit("authenticate", user.tenant_id);
      socket.on('new_qrorder', async (payload)=>{
        try {
          const totalQROrders = await _getQROrdersCount();

          setState((prevState)=>({
            ...prevState,
            qrOrdersCount: totalQROrders || 0
          }))
        } catch (error) {
          console.error(error);
        }
      })
    }
  }

  const cartHandlers = usePosCart({
    state, setState, t, openDialog, playTapSound,
    dialogNotesIndexRef, dialogNotesTextRef, categoryFilterDropdownRef,
  });
  const draftHandlers = usePosDrafts({
    state, setState, t, openDialog, closeDialog, playTapSound, draftTitleRef,
  });
  const qrHandlers = usePosQrOrders({
    state, setState, t, openDialog, closeDialog, playTapSound, tableRef,
  });
  const customerHandlers = usePosCustomers({
    state, setState, t, openDialog, closeDialog, searchCustomerRef,
  });
  const checkoutHandlers = usePosCheckout({
    state, setState, t, openDialog, closeDialog, playTapSound, connectivity,
    diningOptionRef, tableRef, checkoutRequestIdRef, sendNewOrderEvent, _initPOS,
  });

  if(isLoading) {
    return <Page className='px-4 py-3 flex flex-col min-h-0'>
      <div className='mt-4 h-[calc(100vh-136px)] flex gap-4 skeleton'>
        <div className='border border-restro-border-green-light rounded-2xl h-full w-[70%] overflow-y-auto'></div>
        <div className='border border-restro-border-green-light rounded-2xl h-full w-[30%] relative flex flex-col'></div>
      </div>
    </Page>
  }

  const goToMode = useGoToMode(setSearchParams);
  const channelsHeader = (
    <ChannelsHeader mode={mode} goToMode={goToMode} />
  );

  const register = (
    <>
      <PosRegisterView
        state={state}
        setState={setState}
        t={t}
        tChannels={tChannels}
        channelsHeader={channelsHeader}
        searchParams={searchParams}
        setSearchParams={setSearchParams}
        diningOptionRef={diningOptionRef}
        tableRef={tableRef}
        handlers={{ ...cartHandlers, ...draftHandlers, ...qrHandlers, ...customerHandlers, ...checkoutHandlers }}
      />
      <PosDialogsCore
        state={state}
        t={t}
        dialogProps={dialogProps}
        closeDialog={closeDialog}
        dialogNotesIndexRef={dialogNotesIndexRef}
        dialogNotesTextRef={dialogNotesTextRef}
        categoryFilterDropdownRef={categoryFilterDropdownRef}
        draftTitleRef={draftTitleRef}
        handlers={{ ...cartHandlers, ...draftHandlers }}
      />
      <PosDialogsCheckout
        state={state}
        setState={setState}
        t={t}
        dialogProps={dialogProps}
        closeDialog={closeDialog}
        openDialog={openDialog}
        handlers={{ ...customerHandlers, ...checkoutHandlers, ...qrHandlers }}
      />
    </>
  );

  return (
    <PosChannelScreens mode={mode} menuId={menuId} goToMode={goToMode}>
      {register}
    </PosChannelScreens>
  )
}
