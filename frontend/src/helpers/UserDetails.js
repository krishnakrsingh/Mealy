const KEY = 'restroprosaas_user'
export function saveUserDetailsInLocalStorage(user) {
    localStorage.setItem(KEY, JSON.stringify(user));
}

/**
 * Reads the cached user blob from localStorage.
 *
 * SECURITY: this value is fully browser-editable and is used ONLY for UX
 * gating (hiding nav items/routes). Never treat it as an authorization source:
 * the backend re-derives identity/permissions from the signed session on every
 * protected request and remains authoritative.
 */
export function getUserDetailsInLocalStorage() {
    const userStr = localStorage.getItem(KEY);
    if (!userStr || userStr === "undefined") return null;

    try {
        const user = JSON.parse(userStr);
        // J2 backward-compat: older sessions stored the misspelled
        // `planFeautures` key; expose it under the fixed `planFeatures` name.
        if (user && user.planFeatures == null && user.planFeautures != null) {
            user.planFeatures = user.planFeautures;
        }
        return user;
    } catch {
        return null;
    }
}


export function clearUserDetailsInLocalStorage() {
    localStorage.removeItem(KEY);
}