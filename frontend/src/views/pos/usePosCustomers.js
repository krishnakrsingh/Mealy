import { toast } from "react-hot-toast";
import { searchCustomer } from "../../controllers/customers.controller";

/**
 * Customer search handlers, extracted verbatim from POSPage.jsx
 * (lines 853-892 and 1193-1218).
 */
export function usePosCustomers({
  state,
  setState,
  t,
  openDialog,
  closeDialog,
  searchCustomerRef,
}) {

  // search customer modal
  const btnOpenSearchCustomerModal = () => {
    openDialog("modal-search-customer");
  };
  const btnClearSearchCustomer = () => {
    setState({
      ...state,
      customerType: "WALKIN",
      customer: null
    })
  }
  const btnSearchCustomer = async () => {
    const phone = searchCustomerRef.current.value;

    if(!phone) {
      toast.error(t('pos.please_provide_phone'));
      return;
    }

    try {
      toast.loading(t('pos.please_wait'));
      const resp = await searchCustomer(phone);
      toast.dismiss();
      if(resp.status == 200) {
        setState({
          ...state,
          customer: resp.data,
          customerType: "CUSTOMER"
        })
        closeDialog("modal-search-customer")
      }

    } catch (error) {
      console.error(error);
      const message = error.response.data.message || t('pos.error_getting_details');
      toast.dismiss();
      toast.error(message);
    }
  }
  // search customer modal

  const setCustomer = (customer) => {

    if(customer) {
      setState({
        ...state,
        customer: {phone: customer.value, name:customer.label},
        customerType: "CUSTOMER"
      })
      closeDialog("modal-search-customer")
    } else {
      btnClearSearchCustomer();
    }
  }

  const searchCustomersAsync = async (inputValue) => {
    try {
      if(inputValue) {
        const resp = await searchCustomer(inputValue);
        if(resp.status == 200) {
          return resp.data.map((data)=>( {label: `${data.name} - (${data.phone})`, value: data.phone} ));
        }
      }
    } catch (error) {
      console.error(error);
    }
  }

  return {
    btnOpenSearchCustomerModal,
    btnClearSearchCustomer,
    btnSearchCustomer,
    setCustomer,
    searchCustomersAsync,
  };
}

export default usePosCustomers;
