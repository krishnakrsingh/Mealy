import { toast } from "react-hot-toast";
import { getBundles, getDrafts, setDrafts } from "../../controllers/pos.controller";
import { comboSelectionComplete as comboComplete } from "./posUtils";

/**
 * Drafts + combo (bundle) handlers, extracted verbatim from POSPage.jsx
 * (lines 586-743).
 */
export function usePosDrafts({
  state,
  setState,
  t,
  openDialog,
  closeDialog,
  playTapSound,
  draftTitleRef,
}) {
  const { cartItems, menuItems } = state;
  const comboSelectionComplete = (bundle) => comboComplete(bundle, state.bundleSelections);

  // drafts
  const btnOpenSaveDraftModal = () => {
    if(cartItems.length == 0) {
      toast.error(t('pos.empty_cart'));
      return;
    }
    openDialog('modal-save-draft')
  }
  const btnAddtoDrafts = async () => {
    const drafts = await getDrafts();

    const nameRef = draftTitleRef.current.value || "";
    const date = new Date().toLocaleString();

    const draftItem = {
      id: `d-${Date.now()}`,
      nameRef: nameRef,
      date,
      cart: cartItems
    };

    drafts.push(draftItem);

    await setDrafts(drafts);
    setState({
      ...state,
      cartItems: []
    })
  };

  const btnInitNewOrder = () => {
    setState({
      ...state,
      cartItems: [],
      customer: null,
      customerType: "WALKIN",
      selectedQrOrderItem: null,
    })
    playTapSound();
  }

  const btnOpenDraftsModal = async () => {
    const drafts = await getDrafts();
    setState({
      ...state,
      drafts: [...drafts]
    });
    openDialog("modal-drafts");
  }

  const btnDeleteDraftItem = async index => {
    const drafts = await getDrafts();
    const newDrafts = drafts.filter((v,i)=>i!=index);

    await setDrafts(newDrafts);

    setState({
      ...state,
      drafts: [...newDrafts]
    });
  };

  const btnClearDrafts = async () => {
    await setDrafts([]);
    setState({
      ...state,
      drafts: []
    });
  };
  const btnSelectDraftItemToCart = draftItem => {
    const {nameRef, date, cart} = draftItem;

    setState({
      ...state,
      cartItems: [...cart]
    });

    closeDialog("modal-drafts");
  };
  // drafts

  // combos (1.21) — the bundles of this tenant, offered as one add per selection
  const btnOpenCombosModal = async () => {
    try {
      const response = await getBundles();
      const body = response?.data;
      const rows = body && typeof body === "object" && "data" in body ? body.data : body;
      setState((prev) => ({
        ...prev,
        bundles: Array.isArray(rows) ? rows : [],
        bundleSelections: {},
      }));
    } catch (error) {
      setState((prev) => ({ ...prev, bundles: [] }));
      toast.error(t('pos.combos_load_failed'));
    }
    openDialog('modal-combos');
  };

  const setBundleChoice = (bundleId, group, bundleItemId) => {
    setState((prev) => ({
      ...prev,
      bundleSelections: {
        ...prev.bundleSelections,
        [bundleId]: {
          ...(prev.bundleSelections[bundleId] || {}),
          [group]: Number(bundleItemId),
        },
      },
    }));
  };

  const btnAddBundle = (bundle) => {
    const selection = (state.bundleSelections && state.bundleSelections[bundle.id]) || {};
    const menuById = new Map((menuItems || []).map((item) => [Number(item.id), item]));
    const components = bundle.items || [];
    const isPercentDiscount =
      bundle.pricing_mode === "component_discount" && bundle.discount_type === "percent";
    const discountPercent = Math.min(100, Math.max(0, Number(bundle.discount_value) || 0));
    const lines = [];

    for (const item of components) {
      if (item.is_choice && item.choice_group && selection[item.choice_group] !== Number(item.id)) {
        continue; // one alternative per choice group
      }
      const menu = menuById.get(Number(item.menu_item_id));
      if (!menu) {
        toast.error(`${item.name || item.menu_item_id} is not available on this terminal`);
        return;
      }
      const menuPrice = Number(menu.price) || 0;
      let unitPrice;
      if (item.price_override_minor !== null && item.price_override_minor !== undefined) {
        unitPrice = Number(item.price_override_minor) / 100;
      } else if (isPercentDiscount) {
        unitPrice = Math.round(menuPrice * 100 * (100 - discountPercent) / 100) / 100;
      } else {
        unitPrice = menuPrice;
      }
      lines.push({
        ...menu,
        price: unitPrice,
        quantity: item.is_choice ? 1 : Math.max(1, Number(item.quantity) || 1),
        notes: `Combo: ${bundle.name}`,
        bundle_id: bundle.id,
      });
    }

    setState((prev) => ({
      ...prev,
      cartItems: [...(prev.cartItems || []), ...lines],
    }));
    closeDialog('modal-combos');
    toast.success(t('pos.combo_added'));
    playTapSound();
  };

  return {
    btnOpenSaveDraftModal,
    btnAddtoDrafts,
    btnInitNewOrder,
    btnOpenDraftsModal,
    btnDeleteDraftItem,
    btnClearDrafts,
    btnSelectDraftItemToCart,
    btnOpenCombosModal,
    setBundleChoice,
    comboSelectionComplete,
    btnAddBundle,
  };
}

export default usePosDrafts;
