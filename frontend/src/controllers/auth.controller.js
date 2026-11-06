import ApiClient from "../helpers/ApiClient";
import { clearUserDetailsInLocalStorage } from "../helpers/UserDetails";
import useSWR from "swr";
import { evictOnLogout } from "../utils/logoutEviction";

export async function signIn(username, password) {
    try {
        const response = await ApiClient.post(`/auth/signin`, {
            username, password
        });

        return response;
    } catch (error) {
        throw error;
    }
}

export async function signUp(biz_name, username, password) {
    try {
        const response = await ApiClient.post(`/auth/signup`, {
            biz_name, username, password
        });

        return response;
    } catch (error) {
        throw error;
    }
}

export async function signOut() {
    try {
        const response = await ApiClient.post(`/auth/signout`);

        clearUserDetailsInLocalStorage();
        await evictOnLogout();

        return response;
    } catch (error) {
        clearUserDetailsInLocalStorage();
        await evictOnLogout();
        throw error;
    }
}

export async function forgotPassword(email) {
    try {
        const response = await ApiClient.post(`/auth/forgot-password`, {
            username: email
        });

        return response;
    } catch (error) {
        throw error;
    }
}

export async function resetPassword(token, password) {
    try {
        const response = await ApiClient.post(`/auth/reset-password/${token}`, {
            password
        });

        return response;
    } catch (error) {
        throw error;
    }
}

export async function getStripeSubscriptionURL(productLookupKey, isTrial, trialDays) {
    try {
        const response = await ApiClient.post(`/auth/stripe-product-lookup`, {
            id: productLookupKey,
            is_trial: isTrial, 
            trial_days: trialDays
        });
        return response;
    } catch (error) {
        throw error;
    }
}


const fetcher = (url) => ApiClient.get(url).then((res) => res.data);

export function useSubscriptionDetails() {
  const APIURL = `/auth/subscription-details`;
  const { data, error, isLoading } = useSWR(APIURL, fetcher);
  return {
    data,
    error,
    isLoading,
    APIURL,
  };
}

export async function cancelSubscription(subscriptionId) {
    try {
        const response = await ApiClient.post(`/auth/cancel-subscription`, {
            id: subscriptionId
        });
        return response;
    } catch (error) {
        throw error;
    }
}

export async function refreshToken() {
    const response = await ApiClient.post(`/auth/refresh-token`);
    return response;
}
