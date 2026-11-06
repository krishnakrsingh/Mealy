import { toast } from "react-hot-toast";
import {
  addItem as cartAddItem,
  removeItem as cartRemoveItem,
  incrementQuantity as cartIncrement,
  decrementQuantity as cartDecrement,
  setNotes as cartSetNotes,
} from "./cartReducer";
import { canPrepareMenuItem } from "./posUtils";

/**
 * Cart + variant/addon + notes + category handlers, extracted verbatim from
 * POSPage.jsx (lines 424-584). All state access flows through the passed-in
 * POS state object so ordering and behaviour are unchanged.
 */
export function usePosCart({
  state,
  setState,
  t,
  openDialog,
  playTapSound,
  dialogNotesIndexRef,
  dialogNotesTextRef,
  categoryFilterDropdownRef,
}) {
  const { cartItems, selectedCategory, selectedItemId, menuItems } = state;

  // cart (canPrepareMenuItem lives in ./pos/posUtils)
  function addItemToCart(item) {

    if (!canPrepareMenuItem(item, 1)) {
      toast.error(t('inventory.insufficient_stock_message_pos'));
      return;
    }

    setState({
      ...state,
      cartItems: cartAddItem(cartItems || [], item)
    })
    playTapSound();
  }

  function removeItemFromCart(index) {
    setState({
      ...state,
      cartItems: cartRemoveItem(cartItems, index)
    })
    playTapSound();
  }

  function addCartItemQuantity(index, currentQuantity) {
    const newQuantity = currentQuantity + 1;

    if (!canPrepareMenuItem(cartItems[index], newQuantity, cartItems[index].variant_id, cartItems[index].addons_ids)) {
      toast.error(t('inventory.insufficient_stock_message_pos'));
      return;
    }

    setState({
      ...state,
      cartItems: cartIncrement(cartItems, index)
    });
    playTapSound();
  }
  function minusCartItemQuantity(index, currentQuantity) {
    setState({
      ...state,
      cartItems: cartDecrement(cartItems, index)
    });
    playTapSound();
  }
  // cart

  // order notes
  const btnOpenNotesModal = (index, notes) => {
    dialogNotesIndexRef.current.value = index;
    dialogNotesTextRef.current.value = notes;
    openDialog('modal-notes')
  }
  const btnAddNotes = () => {
    const index = dialogNotesIndexRef.current.value;
    const notes = dialogNotesTextRef.current.value || null;

    setState({
      ...state,
      cartItems: cartSetNotes(cartItems, index, notes)
    })
  };
  // order notes

  // category filter modal
  const btnOpenCategoryFilterModal = () => {
    categoryFilterDropdownRef.current.value = selectedCategory;
    openDialog('modal-categories')
  }
  const btnApplyCategoryFilter = () => {
    const selectedCategoryFromDropdown = categoryFilterDropdownRef.current.value || "";
    setState({
      ...state,
      selectedCategory: selectedCategoryFromDropdown
    })
  }
  const btnClearSelectedCategory = () => {
    setState({
      ...state,
      selectedCategory: "all"
    })
  };
  // category filter modal

  // variant, addon modal

  const resetVariantsAndAddons = () => {
    const itemVariants = document.getElementsByName("variants");
    itemVariants.forEach((item, index) => {
      item.checked = index === 0;
    });

    const itemAddons = document.getElementsByName("addons");
    itemAddons.forEach((item) => {
      item.checked = false;
    });
  };

  const btnOpenVariantAndAddonModal = (menuItemId) => {

    resetVariantsAndAddons();

    setState({
      ...state,
      selectedItemId: menuItemId
    })
    openDialog('modal-variants-addons')
  }
  const btnAddMenuItemToCartWithVariantsAndAddon = () => {
    let price = 0;
    let selectedVariantId = null;
    const selectedAddonsId = [];

    const itemVariants = document.getElementsByName("variants");
    itemVariants.forEach((item)=>{
      if(item.checked) {
        selectedVariantId = item.value;
        return;
      }
    })

    const itemAddons = document.getElementsByName("addons");
    itemAddons.forEach((item)=>{
      if(item.checked) {
        selectedAddonsId.push(item.value);
      }
    })

    // get selected menu item
    const selectedItem = menuItems.find((item)=>item.id == selectedItemId);

    const addons = selectedItem?.addons || [];
    const variants = selectedItem?.variants || [];

    let selectedVariant = null;
    if(selectedVariantId) {
      selectedVariant = variants.find((v)=>v.id == selectedVariantId);
      price = parseFloat(selectedVariant.price);
    } else {
      price = parseFloat(selectedVariant?.price ?? selectedItem.price)
    }

    let selectedAddons = [];
    if(selectedAddonsId.length > 0) {
      selectedAddons = selectedAddonsId.map((addonId)=>addons.find((addon)=>addon.id == addonId))
      selectedAddons.forEach((addon)=>{
        const addonPrice = parseFloat(addon.price);
        price = price + addonPrice
      });
    }

    const canPrepare = canPrepareMenuItem(selectedItem, 1/**quantity */, selectedVariantId, selectedAddonsId);

    if (!canPrepare) {
      toast.error(t('inventory.insufficient_stock_message_pos'));
      return;
    }

    const itemCart = {...selectedItem, price: price, variant_id: selectedVariantId, variant: selectedVariant, addons_ids: selectedAddonsId, addons: selectedAddons}
    addItemToCart(itemCart)
  };
  // variant, addon modal

  return {
    addItemToCart,
    removeItemFromCart,
    addCartItemQuantity,
    minusCartItemQuantity,
    btnOpenNotesModal,
    btnAddNotes,
    btnOpenCategoryFilterModal,
    btnApplyCategoryFilter,
    btnClearSelectedCategory,
    btnOpenVariantAndAddonModal,
    btnAddMenuItemToCartWithVariantsAndAddon,
  };
}

export default usePosCart;
