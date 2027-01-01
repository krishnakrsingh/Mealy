import React from "react";
import { Link } from "react-router-dom";
import { clsx } from "clsx";
import { IconPlus, IconNotes, IconArmchair, IconSearch, IconDeviceFloppy, IconChefHat, IconCash, IconMinus, IconNote, IconTrash, IconCarrot, IconQrcode, IconLayout2, IconX } from "@tabler/icons-react";
import { iconStroke } from "../../config/config";
import Page from "../../components/Page";
import OfflineBanner from "../../components/sync/OfflineBanner";
import POSMenuItemDetailedView from "../../components/POSMenuItemDetailedView";
import POSMenuItemCompactView from "../../components/POSMenuItemCompactView";
import MenuPicker from "../../components/pos/MenuPicker";
import TouchCartActions from "../../components/pos/TouchCartActions";
import VirtualKeypad from "../../components/pos/VirtualKeypad";
import BillingMenu from "../features/billing/BillingMenu";
import { useTheme } from "../../contexts/ThemeContext";
import { usePOSChannels } from "../features/channels/api";
import useTouchMode from "../../components/pos/useTouchMode";

/**
 * The register screen (menu list + cart + virtual keypad), extracted
 * verbatim from POSPage.jsx lines 1222-1544. All callbacks and state arrive
 * as props from POSPage; dialog elements live in PosDialogsCore /
 * PosDialogsCheckout.
 */
export function PosRegisterView({
  state,
  setState,
  t,
  tChannels,
  channelsHeader,
  searchParams,
  setSearchParams,
  diningOptionRef,
  tableRef,
  handlers,
}) {
  const { theme } = useTheme();
  const { touchMode: touch } = useTouchMode();
  const { categories, searchQuery, selectedCategory, cartItems, customer, customerType, storeTables, currency } = state;
  const { data: channels } = usePOSChannels();
  const allMenus = channels?.allMenus || [];
  const activeMenus = channels?.menus || [];
  const menuId = searchParams.get("menu");
  const activeMenuId = menuId ? Number(menuId) : null;
  const visibleMenuItems = React.useMemo(() => {
    const menuItems = state.menuItems || [];
    if (!activeMenuId) return menuItems;
    const ids = channels?.menuItemsByMenu?.[activeMenuId];
    if (!ids || !ids.length) return menuItems;
    const allowed = new Set(ids.map((id) => Number(id)));
    return menuItems.filter((item) => allowed.has(Number(item.id)));
  }, [activeMenuId, channels, state.menuItems]);
  const {
    btnInitNewOrder,
    btnShowQROrdersModal,
    btnOpenDraftsModal,
    btnOpenCombosModal,
    btnOpenVariantAndAddonModal,
    addItemToCart,
    btnOpenSearchCustomerModal,
    addCartItemQuantity,
    minusCartItemQuantity,
    removeItemFromCart,
    btnOpenNotesModal,
    btnOpenSaveDraftModal,
    btnShowSendToKitchenModal,
    btnShowPayAndSendToKitchenModal,
  } = handlers;

  return (
    <Page className="px-4 py-3 flex flex-col min-h-0">
      <div className="flex md:items-center justify-between flex-col md:flex-row gap-2">
        <h3>{t('pos.title')}</h3>
        <div className='flex flex-wrap items-center gap-4'>
          <button onClick={btnInitNewOrder} className = "text-sm rounded-lg border transition active:scale-95 hover:shadow-lg px-2 py-1 flex items-center gap-1 text-mealy-text bg-mealy-gray border-mealy-border-green hover:bg-mealy-button-hover">
            <IconPlus size={18} stroke={iconStroke}  /> {t('pos.new_order')}
          </button>

          {/* QR Menu Orders */}
          <button
          onClick={btnShowQROrdersModal}
          className = "relative text-sm rounded-lg border transition active:scale-95 hover:shadow-lg px-2 py-1 flex items-center gap-1 text-mealy-text bg-mealy-gray border-mealy-border-green hover:bg-mealy-button-hover">
            <IconQrcode size={18} stroke={iconStroke}  /> {t('pos.qr_menu_orders')}

            {state.qrOrdersCount > 0 && <div className='absolute -top-2 -right-2 w-4 h-4 rounded-full bg-red-500 text-white text-xs flex items-center justify-center'> {state.qrOrdersCount}
            </div>}
          </button>
          {/* QR Menu Orders */}

          <button onClick={btnOpenDraftsModal} className = "relative text-sm rounded-lg border transition active:scale-95 hover:shadow-lg text-gray-500 px-2 py-1 flex items-center gap-1 text-mealy-text bg-mealy-gray border-mealy-border-green hover:bg-mealy-button-hover">
            <IconNotes size={18} stroke={iconStroke}  /> {t('pos.drafts_list')}
          </button>

          {/* Combos (1.21) */}
          <button onClick={btnOpenCombosModal} className = "relative text-sm rounded-lg border transition active:scale-95 hover:shadow-lg text-gray-500 px-2 py-1 flex items-center gap-1 text-mealy-text bg-mealy-gray border-mealy-border-green hover:bg-mealy-button-hover">
            <IconCarrot size={18} stroke={iconStroke}  /> {t('pos.combos')}
          </button>

          <Link to="/dashboard/orders" className = "relative text-sm rounded-lg border transition active:scale-95 hover:shadow-lg text-gray-500 px-2 py-1 flex items-center gap-1 text-mealy-text bg-mealy-gray border-mealy-border-green hover:bg-mealy-button-hover">
            <IconArmchair size={18} stroke={iconStroke} /> {t('pos.table_orders')}
          </Link>

          {/* Billing: discounts, coupons, payments, cash session, day close */}
          <BillingMenu />

          {/* Channels: waiter, kiosk, takeaway, menus, branding */}
          {channelsHeader}
        </div>
      </div>

      {/* the brand strip of the header (18.7) */}
      <div aria-hidden="true" className="mt-2 h-1 w-full rounded-full" style={{ background: 'var(--brand-primary, #16a34a)' }}></div>
      {/* the offline banner (16.7) */}
      <div className="mt-2"><OfflineBanner /></div>

      <div className='mt-4 md:h-[calc(100vh-136px)] flex flex-col-reverse md:flex-row gap-4'>

        {/* pos items */}
        <div className = "h-full md:w-[70%] overflow-y-auto scrollbar-none border rounded-2xl border-mealy-border-green">
          {/* the menus that are served right now */}
          {allMenus.length ? (
            <div className="border-b border-mealy-border-green px-4 py-2">
              <MenuPicker
                menus={allMenus}
                value={activeMenuId}
                onChange={(id) => {
                  const next = new URLSearchParams(searchParams);
                  if (id) next.set('menu', String(id));
                  else next.delete('menu');
                  setSearchParams(next);
                }}
                allLabel={tChannels('channels.common.all')}
                onSelectAll={() => {
                  const next = new URLSearchParams(searchParams);
                  next.delete('menu');
                  setSearchParams(next);
                }}
              />
              {activeMenuId && !activeMenus.some((menu) => Number(menu.id) === Number(activeMenuId)) ? (
                <p className="mt-1 text-xs text-mealy-text">
                  {tChannels('channels.menus.closed_now')}
                </p>
              ) : null}
            </div>
          ) : null}
          {/* categories, search, toggle View*/}
         <div className="bg-background flex gap-2 justify-between sticky top-0 w-full z-10 px-4 py-3 rounded-t-2xl">
            <div className="flex overflow-x-auto space-x-2 text-sm custom-scroll-wrapper scrollbar scrollbar-none custom-scroll-div-horizon-smooth">
              <div className="flex overflow-x-auto space-x-2 text-sm scrollbar scrollbar-none custom-scroll-div-horizon-smooth">
                <button
                  className={`min-w-28 px-4 py-2 rounded-xl ${selectedCategory === "all"  ? theme === 'dark' ? 'bg-mealy-green-dark-mode text-white' : 'bg-mealy-green text-white' : theme=== 'dark' ? 'bg-mealy-bg-seconday-dark-mode' : 'bg-gray-100 text-gray-600'}`}
                  onClick={() => {
                    setState({
                      ...state,
                      selectedCategory: 'all'
                    })
                  }}
                >
                  {t('pos.all')}
                </button>
                {categories.filter((category) => category.is_enabled).map((category, index) => (
                <button
                    key={index}
                    className={`min-w-fit px-4 py-2 rounded-xl ${selectedCategory === category.id  ? theme === 'dark' ? 'bg-mealy-green-dark-mode text-white' : 'bg-mealy-green text-white' : theme=== 'dark' ? 'bg-mealy-bg-seconday-dark-mode' : 'bg-gray-100 text-gray-600'}`}
                    onClick={() => {
                      setState({
                        ...state,
                        selectedCategory: category.id
                      })
                    }}
                  >
                    {category.title}
                </button>
                ))}
              </div>
            </div>
            <div className="flex items-center gap-2">
              <label className="flex items-center w-60 rounded-xl px-3 py-2 gap-2 bg-mealy-gray border border-mealy-border-green">
                <IconSearch size={18} stroke={iconStroke} /> 
                 <input value={searchQuery} onChange={e=>setState({...state, searchQuery: e.target.value})} type="search" placeholder={t('appbar.search_placeholder')} className='w-full bg-transparent outline-none' />
              </label>
              <button
              className={clsx(`px-3 py-2 rounded-xl`,
                theme === "dark" ? state.view === "compact" ? "text-mealy-green bg-mealy-bg-seconday-dark-mode hover:bg-mealy-bg-hover-dark-mode" : "text-gray-300 bg-mealy-bg-seconday-dark-mode hover:bg-mealy-bg-hover-dark-mode" : state.view === "compact" ? "text-mealy-green bg-gray-100  hover:bg-gray-200" : "text-gray-400 bg-gray-100  hover:bg-gray-200"
)}
              onClick={() => {
                const newView = state.view === 'detailed' ? 'compact' : 'detailed';
                setState((prev) => ({
                  ...prev,
                  view: newView
                }));
                sessionStorage.setItem('view', newView);
              }}>
                <IconLayout2 size={24} stroke={2}/>
              </button>
            </div>
          </div>
          {/* categories, search */}

          {/* list */}
          <div className='flex-1 h-full pt-3'>
          {state.view == 'detailed' ?
            <POSMenuItemDetailedView
              menuItems={visibleMenuItems}
              selectedCategory={selectedCategory}
              categories={categories}
              searchQuery={searchQuery}
              currency={currency}
              btnOpenVariantAndAddonModal={btnOpenVariantAndAddonModal}
              addItemToCart={addItemToCart}
            />:
            <POSMenuItemCompactView
              menuItems={visibleMenuItems}
              selectedCategory={selectedCategory}
              categories={categories}
              searchQuery={searchQuery}
              currency={currency}
              btnOpenVariantAndAddonModal={btnOpenVariantAndAddonModal}
              addItemToCart={addItemToCart}
            />
          }
          </div>
          {/* list */}

        </div>
        {/* pos items */}

        {/* cart */}
        <div className = "flex flex-col h-full md:w-[30%] relative border rounded-2xl border-mealy-border-green">

          <div className = "sticky w-full px-4 py-3 border-b rounded-t-2xl border-mealy-border-green">
            {/* search customer */}
            <div onClick={btnOpenSearchCustomerModal} className="flex items-center gap-2">
              <input value={customerType=="WALKIN"?t('pos.walkin_customer'):`${customer.name}`} type="text" placeholder={t('pos.search_customer')} className= "flex items-center gap-1 text-sm w-full px-4 py-2 transition active:scale-95 hover:shadow-lg border rounded-lg bg-mealy-gray border-mealy-border-green hover:bg-mealy-button-hover outline-mealy-border-green"/>
              <button onClick={btnOpenSearchCustomerModal} className = "flex items-center justify-center w-9 h-9 transition active:scale-95 rounded-lg hover:shadow-lg bg-mealy-gray border border-mealy-border-green hover:bg-mealy-button-hover">
                <IconSearch size={18} stroke={iconStroke} />
              </button>
            </div>
            {/* search customer */}

            {/* delivery type */}
            <select ref={diningOptionRef} data-testid="pos-delivery-type" className="mt-3 text-sm w-full border rounded-lg px-4 py-2 justify-center bg-mealy-gray border-mealy-border-green hover:bg-mealy-button-hover focus:outline-mealy-border-green">
              <option value="">{t('pos.select_dining_option')}</option>
              <option value="dinein">{t('pos.dinein')}</option>
              <option value="delivery">{t('pos.delivery')}</option>
              <option value="takeaway">{t('pos.takeaway')}</option>
            </select>
            {/* delivery type */}

            {/* table selection */}
            <select ref={tableRef} data-testid="pos-table" className="mt-3 text-sm w-full border rounded-lg px-4 py-2 justify-center bg-mealy-gray border-mealy-border-green hover:bg-mealy-button-hover focus:outline-mealy-border-green">
              <option value="">{t('pos.select_table')}</option>
              {
                storeTables.map((table, index)=>{
                  return <option value={table.id} key={index}>{table.table_title} ({table.seating_capacity} {t('pos.person')}) - {table.floor}</option>
                })
              }
            </select>
            {/* table selection */}
          </div>

          {/* items */}
          <div className='flex-1 flex flex-col gap-4 overflow-y-auto px-4 pb-36'>
            <div className="h-1"></div>
            {cartItems?.map((cartItem, i)=>{
              const {quantity, notes, title, price, variant, addons} = cartItem;
              const itemTotal = price * quantity;
              return <div key={i} className="text-sm rounded-lg p-2 relative border border-mealy-border-green">
                <p>#{i+1} {title} x {quantity}</p>
                <p className='mt-1'>{currency}{Number(price).toFixed(2)} <span className='text-xs'>x {quantity}</span> <span className='font-bold'>= {currency}{itemTotal.toFixed(2)}</span></p>
                {notes && <p className="mt-1 text-xs text-gray-400">
                  {t('pos.notes')}: {notes}
                </p>
                }

                {variant && <p className="mt-1 text-xs text-gray-400">{t('pos.variant')}: {variant.title}</p>}
                {(addons && addons?.length > 0 ) && <p className="mt-1 text-xs text-gray-400">{t('pos.addons')}: {addons?.map((addon)=>(`${addon.title}`))?.join(", ")}</p>}

                <div className="flex items-center justify-between gap-2 w-full mt-4">
                  <div className='flex items-center gap-2'>
                    {touch ? (
                      <TouchCartActions
                        quantity={quantity}
                        size="lg"
                        onIncrease={() => addCartItemQuantity(i, quantity)}
                        onDecrease={() => minusCartItemQuantity(i, quantity)}
                        onRemove={() => removeItemFromCart(i)}
                        increaseLabel={tChannels('channels.pos.quantity')}
                        decreaseLabel={tChannels('channels.pos.quantity')}
                        removeLabel={tChannels('channels.common.delete')}
                      />
                    ) : (
                      <>
                        <button onClick={()=>{
                          minusCartItemQuantity(i, quantity);
                        }} className="btn btn-square btn-xs rounded-md bg-mealy-gray hover:bg-mealy-button-hover focus:outline-none focus-visible:ring-2 focus-visible:ring-mealy-green">
                          <IconMinus stroke={iconStroke} size={18} />
                        </button>
                        <button
                          onClick={() => setState({ ...state, keypadIndex: i })}
                          aria-label={`${tChannels('channels.pos.quantity')}: ${quantity}`}
                          className="w-8 h-8 flex items-center justify-center font-semibold rounded focus:outline-none focus-visible:ring-2 focus-visible:ring-mealy-green"
                        >
                          {quantity}
                        </button>
                        <button onClick={()=>{
                          addCartItemQuantity(i, quantity);
                        }} className = "btn btn-square btn-xs rounded-md bg-mealy-gray hover:bg-mealy-button-hover focus:outline-none focus-visible:ring-2 focus-visible:ring-mealy-green">
                          <IconPlus stroke={iconStroke} size={18} />
                        </button>
                      </>
                    )}
                  </div>
                  <div>
                    <button
                      onClick={() => btnOpenNotesModal(i, notes)}
                      title={t("pos.add_notes")}
                      className="flex items-center text-xs whitespace-nowrap transition active:scale-95 px-2.5 py-1.5 gap-1 rounded-full border border-mealy-border-green bg-mealy-gray hover:bg-mealy-button-hover"
                    >
                      <IconNote size={15} stroke={iconStroke} />
                      <span>Notes</span>
                    </button>
                  </div>
                </div>

                {/* action btn delete */}
                <button onClick={()=>{
                  removeItemFromCart(i);
                }} className = "flex items-center justify-center absolute right-2 top-2 text-mealy-red rounded-full w-6 h-6 transition bg-mealy-gray hover:bg-mealy-button-hover ">
                  <IconTrash stroke={iconStroke} size={14} />
                </button>
                {/* action btn delete */}
              </div>
            })}
          </div>
          {/* items */}

          {/* actions */}
          <div className = "absolute w-full bottom-0 pb-4 rounded-b-2xl px-4 backdrop-blur border border-t border-b-0 border-l-0 border-r-0 border-mealy-border-green">
            <div className="flex items-center flex-col lg:flex-row gap-2 mt-4">
              <button onClick={btnOpenSaveDraftModal} className = "flex items-center flex-1 lg:flex-none text-sm transition active:scale-95 hover:shadow-lg px-2 py-2 gap-1 text-mealy-text border rounded-lg border-mealy-border-green bg-mealy-gray hover:bg-mealy-button-hover">
                <IconDeviceFloppy size={18} stroke={iconStroke}  /> {t('pos.draft')}
              </button>

              <button onClick={btnShowSendToKitchenModal} className = "flex-1 flex justify-center items-center text-sm transition active:scale-95 hover:shadow-lg px-2 py-2  gap-1 text-mealy-text border rounded-lg border-mealy-border-green bg-mealy-gray hover:bg-mealy-button-hover">
                <div><IconChefHat size={18} stroke={iconStroke}  /></div> <p>{t('pos.send_to_kitchen')}</p>
              </button>
            </div>
            <div className="mt-2">
              <button onClick={btnShowPayAndSendToKitchenModal} data-testid="pos-pay" className="flex items-center justify-center text-sm transition active:scale-95 hover:shadow-lg px-2 py-2 w-full gap-1 text-white border rounded-lg border-mealy-border-green bg-mealy-green hover:bg-mealy-green-button-hover">
                <div><IconCash size={18} stroke={iconStroke}  /></div> <p>{t('pos.create_receipt_pay')}</p>
              </button>
            </div>
          </div>
          {/* actions */}

        </div>
        {/* cart */}

      </div>
      {/* dialog: the virtual keypad (the quantity of a line) */}
      {state.keypadIndex !== null ? (
        <div className="fixed inset-0 z-[10000] flex items-end justify-center bg-black/50 p-4 sm:items-center">
          <div className="w-full max-w-sm rounded-2xl border border-mealy-border-green bg-background p-4">
            <div className="mb-3 flex items-center justify-between">
              <h3 className="font-bold text-lg">{tChannels('channels.pos.quantity')}</h3>
              <button
                onClick={() => setState({ ...state, keypadIndex: null })}
                aria-label={tChannels('channels.common.close')}
                className="rounded-full p-2 text-mealy-red transition hover:bg-mealy-button-hover focus:outline-none focus-visible:ring-2 focus-visible:ring-mealy-green"
              >
                <IconX size={18} stroke={iconStroke} />
              </button>
            </div>

            <VirtualKeypad
              value={String(state.cartItems[state.keypadIndex]?.quantity ?? 1)}
              label={tChannels('channels.pos.quantity')}
              onChange={(value) => {
                const quantity = Math.max(1, parseInt(value || "1", 10) || 1);
                const items = [...state.cartItems];
                const index = state.keypadIndex;
                if (items[index]) items[index] = { ...items[index], quantity };
                setState({ ...state, cartItems: items });
              }}
              onSubmit={() => setState({ ...state, keypadIndex: null })}
            />
          </div>
        </div>
      ) : null}
    </Page>
  );
}

export default PosRegisterView;
