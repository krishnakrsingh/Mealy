/**
 * Talk-to-POS voice navigation.
 *
 * NO language model is involved: the Web Speech API transcribes a phrase and
 * a local, deterministic matcher maps it onto a navigation intent. An unknown
 * phrase does nothing.
 *
 * The matcher is a PURE function — `matchVoiceIntent(transcript)` always
 * returns the same result for the same transcript — so it is unit tested
 * directly (see `backend/test/ai/voice_navigation.test.js`).
 */

/** The confidence a phrase needs before it navigates anywhere. */
export const VOICE_CONFIDENCE_THRESHOLD = 0.6;

/**
 * The navigation intents and the phrases that trigger them.
 *
 * The phrases are deliberately short and local — a waiter says "open
 * kitchen", not a full sentence.
 */
export const VOICE_INTENTS = [
  {
    intent: "kitchen",
    label: "Open the kitchen display",
    route: "/dashboard/kitchen",
    phrases: ["kitchen", "kitchen display", "kds", "expo", "kitchen screen"],
  },
  {
    intent: "tables",
    label: "Go to the tables",
    route: "/dashboard/dining/table-map",
    phrases: ["tables", "table", "table map", "floor plan", "dining tables"],
  },
  {
    intent: "shift",
    label: "Open my shift",
    route: "/dashboard/billing/shifts",
    phrases: ["my shift", "shift", "shifts", "attendance", "clock in", "time sheet"],
  },
  {
    intent: "orders",
    label: "Open the orders",
    route: "/dashboard/orders",
    phrases: ["orders", "order", "order list", "order history", "order screen"],
  },
  {
    intent: "reports",
    label: "Open the reports",
    route: "/dashboard/reports",
    phrases: ["reports", "report", "analytics", "statistics"],
  },
  {
    intent: "pos",
    label: "Open the POS",
    route: "/dashboard/pos",
    phrases: ["pos", "point of sale", "new order", "cashier", "billing screen", "checkout"],
  },
];

/**
 * Normalise a phrase: lower case, no punctuation, single spaces.
 * @param {string} value
 * @returns {string}
 */
export function normalisePhrase(value) {
  return String(value ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * How well a phrase matches one trigger.
 *
 * @param {string} text the normalised transcript
 * @param {string} phrase the normalised trigger
 * @returns {number} between 0 and 1
 */
export function scorePhrase(text, phrase) {
  if (!text || !phrase) return 0;
  if (text === phrase) return 1;
  if (text.includes(phrase)) return 0.9;

  const phraseTokens = phrase.split(" ").filter(Boolean);
  const textTokens = new Set(text.split(" ").filter(Boolean));
  if (!phraseTokens.length) return 0;

  const hits = phraseTokens.filter((token) => textTokens.has(token)).length;
  if (!hits) return 0;

  return (hits / phraseTokens.length) * 0.8;
}

/**
 * Match a transcript against the intents.
 *
 * @param {string} transcript what the user said
 * @param {object} [options]
 * @param {number} [options.threshold] the confidence a phrase needs
 * @returns {{intent:string, label:string, route:string, confidence:number, phrase:string}|null}
 */
export function matchVoiceIntent(transcript, options = {}) {
  const threshold = Number.isFinite(options.threshold)
    ? options.threshold
    : VOICE_CONFIDENCE_THRESHOLD;

  const text = normalisePhrase(transcript);
  if (!text) return null;

  let best = null;

  for (const entry of VOICE_INTENTS) {
    for (const phrase of entry.phrases) {
      const confidence = scorePhrase(text, normalisePhrase(phrase));
      if (!best || confidence > best.confidence) {
        best = {
          intent: entry.intent,
          label: entry.label,
          route: entry.route,
          confidence,
          phrase: normalisePhrase(phrase),
        };
      }
    }
  }

  if (!best || best.confidence < threshold) return null;
  return best;
}

/**
 * Whether the browser can listen.
 * @returns {boolean}
 */
export function isVoiceSupported() {
  if (typeof window === "undefined") return false;
  const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  return Boolean(Recognition);
}
