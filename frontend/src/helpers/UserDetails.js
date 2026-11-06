const KEY = 'restroprosaas_user'
export function saveUserDetailsInLocalStorage(user) {
    localStorage.setItem(KEY, JSON.stringify(user));
}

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