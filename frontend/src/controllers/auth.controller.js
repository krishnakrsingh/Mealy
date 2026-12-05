import ApiClient from "../helpers/ApiClient";
import {
  clearUserDetailsInLocalStorage,
  getUserDetailsInLocalStorage,
  saveUserDetailsInLocalStorage,
} from "../helpers/UserDetails";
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

/** Complete a staff sign-in after the password step returned a 2FA challenge. */
export async function verifyTwoFactorLogin(challengeToken, code) {
  const response = await ApiClient.post(`/two-factor/verify-login`, {
    challengeToken,
    code,
  });
  return response;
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

/* Single-flight token refresh. Prod rotates the refresh token on every
 * refresh (strict, single-use, tombstone replay revokes all sessions), so
 * two concurrent POSTs with the same refresh cookie race: the winner
 * rotates, the loser replays the tombstoned hash and is treated as theft.
 * Every caller — the ApiClient interceptor (via dynamic import) and
 * `useAuth` — funnels through `refreshAccessToken()` so only ONE refresh
 * POST is ever in flight globally. */
let refreshInFlight = null;

export function refreshAccessToken() {
    if (refreshInFlight) return refreshInFlight;

    const user = getUserDetailsInLocalStorage();
    const role = user?.role || "";
    const url = role === "superadmin" ? "/superadmin/refresh-token" : "/auth/refresh-token";

    refreshInFlight = ApiClient.post(url)
        .then((response) => {
            const userDetails = response?.data?.userDetails;
            if (role !== "superadmin" && userDetails) {
                try {
                    let normalised = userDetails;
                    try {
                        let pf = normalised.planFeatures ?? normalised.planFeautures ?? normalised.features;
                        if (typeof pf === "string") {
                            const trimmed = pf.trim();
                            if (trimmed.startsWith("[")) pf = JSON.parse(trimmed);
                            else if (trimmed) pf = trimmed.split(",").map((s) => s.trim()).filter(Boolean);
                            else pf = [];
                        }
                        if (Array.isArray(pf)) normalised = { ...normalised, planFeatures: pf };
                        if (typeof normalised.features_description === "string") {
                            const t = normalised.features_description.trim();
                            if (t.startsWith("{")) normalised = { ...normalised, features_description: JSON.parse(t) };
                        }
                    } catch { /* keep raw payload */ }
                    saveUserDetailsInLocalStorage(normalised);
                } catch { /* storage unavailable — cookie still valid */ }
            }
            return response;
        })
        .catch((error) => {
            // Benign cross-tab rotation race: another tab rotated the shared
            // refresh cookie inside the server's 30s grace window. The server
            // returned 401 {code:"TOKEN_ALREADY_ROTATED"} and deliberately did
            // NOT revoke the session — the cookie jar already holds the fresh
            // token. Treat it as a soft success so neither the 401 interceptor
            // nor useAuth force a logout. Genuine dead-refresh failures (no
            // cookie / invalid or revoked token) are rethrown and keep the real
            // forced-logout path.
            if (error?.response?.data?.code === "TOKEN_ALREADY_ROTATED") {
                return { data: { success: true } };
            }
            throw error;
        })
        .finally(() => { refreshInFlight = null; });

    return refreshInFlight;
}
