// Receipt payloads contain customer PII (name/phone/address) and store settings.
// They are only needed for the short-lived print popup, so keep them out of
// persistent localStorage: sessionStorage is tab-scoped and additionally
// expires quickly. The popup opened via window.open inherits a copy of this
// tab's sessionStorage, so the existing print flow keeps working unchanged.
const RECEIPT_KEY = "RESTROPROSAAS__RECEIPT__PRINT";
const RECEIPT_TTL_MS = 2 * 60 * 1000;

export function getDetailsForReceiptPrint() {
    try {
        const raw = sessionStorage.getItem(RECEIPT_KEY);
        if (!raw) return null;

        const envelope = JSON.parse(raw);
        if (!envelope || typeof envelope !== 'object' || !envelope.receipt) {
            sessionStorage.removeItem(RECEIPT_KEY);
            return null;
        }
        if (typeof envelope.expiresAt !== 'number' || Date.now() > envelope.expiresAt) {
            sessionStorage.removeItem(RECEIPT_KEY);
            return null;
        }

        return envelope.receipt;
    } catch {
        sessionStorage.removeItem(RECEIPT_KEY);
        return null;
    }
}

export function setDetailsForReceiptPrint(details) {
    const envelope = {
        receipt: details,
        expiresAt: Date.now() + RECEIPT_TTL_MS,
    };
    sessionStorage.setItem(RECEIPT_KEY, JSON.stringify(envelope));
}

// Exposed so the central logout can clear any in-flight receipt payload.
// Also removes any legacy value written by the old localStorage implementation.
export function clearReceiptPrintDetails() {
    sessionStorage.removeItem(RECEIPT_KEY);
    localStorage.removeItem(RECEIPT_KEY);
}
