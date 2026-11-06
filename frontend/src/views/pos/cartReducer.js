/**
 * Pure cart operations of the POS register.
 *
 * Extracted from POSPage.jsx (which previously mutated cart items inline and
 * spread the whole POS state for every change). These helpers never mutate
 * their inputs and are covered by scripts/cart-reducer-check.cjs.
 */

export function addItem(cart, item) {
  const modified = { ...item, quantity: 1, notes: null };
  return [...(cart || []), modified];
}

export function removeItem(cart, index) {
  return (cart || []).filter((_, i) => i !== index);
}

export function incrementQuantity(cart, index) {
  return (cart || []).map((item, i) =>
    i === index ? { ...item, quantity: Number(item.quantity || 0) + 1 } : item
  );
}

export function decrementQuantity(cart, index) {
  const rows = (cart || [])
    .map((item, i) => (i === index ? { ...item, quantity: Number(item.quantity || 0) - 1 } : item))
    .filter((item, i) => !(i === index && item.quantity === 0));
  return rows;
}

export function setNotes(cart, index, notes) {
  return (cart || []).map((item, i) => (i === index ? { ...item, notes: notes || null } : item));
}

export function clearCart() {
  return [];
}

export function cartReducer(state, action) {
  const cart = state?.cartItems || [];
  switch (action?.type) {
    case "ADD": return { ...state, cartItems: addItem(cart, action.item) };
    case "REMOVE": return { ...state, cartItems: removeItem(cart, action.index) };
    case "INCREMENT": return { ...state, cartItems: incrementQuantity(cart, action.index) };
    case "DECREMENT": return { ...state, cartItems: decrementQuantity(cart, action.index) };
    case "SET_NOTES": return { ...state, cartItems: setNotes(cart, action.index, action.notes) };
    case "CLEAR": return { ...state, cartItems: clearCart() };
    case "SET": return { ...state, cartItems: action.cartItems || [] };
    default: return state;
  }
}

export default cartReducer;
