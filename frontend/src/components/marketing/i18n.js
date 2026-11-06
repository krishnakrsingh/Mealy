/**
 * The catalogue of the public marketing site.
 *
 * The marketing site is public: it must render even when the i18next bundle
 * of the application has not been loaded yet (the visitor may not speak the
 * language of the account). The catalogue therefore lives with the marketing
 * components and is used as a fallback of the global translation function.
 */

import { useCallback, useMemo } from "react";
import { useTranslation } from "react-i18next";

export const MARKETING_NAMESPACE = "marketing";

/** The English catalogue of the marketing site. */
export const marketingEn = {
  nav: {
    home: "Home",
    features: "Features",
    pricing: "Pricing",
    about: "About",
    contact: "Contact",
    legal: "Legal",
    signIn: "Sign in",
    getStarted: "Get started",
  },
  home: {
    title: "The restaurant POS that runs your whole operation",
    subtitle:
      "Billing, kitchen, inventory, staff and delivery in one place — for a single outlet or for a hundred.",
    ctaPrimary: "Start your free trial",
    ctaSecondary: "See the pricing",
    highlights: {
      billing: {
        title: "Billing that reconciles itself",
        body: "Split bills, tips, refunds, discounts with an approval trail and a day close that adds up.",
      },
      kitchen: {
        title: "A kitchen that never misses a ticket",
        body: "KOT routing per station, prep time tracking and a screen the chefs actually read.",
      },
      inventory: {
        title: "Inventory you can trust",
        body: "Recipes, wastage, stock transfers and a purchase order that writes itself.",
      },
      staff: {
        title: "Staff, shifts and payroll",
        body: "Rosters, attendance, leave and payroll built on the same roster your team uses.",
      },
      qr: {
        title: "QR ordering that pays out",
        body: "Your own menu, your own payment gateway, your own margin.",
      },
      delivery: {
        title: "Delivery and takeaways",
        body: "Delivery zones, couriers, dispatch and tracking on one board.",
      },
    },
    trustTitle: "Built for restaurants that have outgrown a billing machine",
  },
  features: {
    title: "Everything a restaurant needs",
    subtitle: "One platform, from the order to the payroll.",
    items: {
      pos: "Point of sale, table service and quick service",
      kitchen: "Kitchen display, KOT routing and printing",
      inventory: "Recipes, stock, procurement and valuation",
      workforce: "Attendance, rosters, leave and payroll",
      loyalty: "Loyalty, gift cards and customer wallets",
      delivery: "Delivery, takeaway and third party channels",
      reports: "Live reports and a scheduled digest",
      platform: "Multi outlet, multi brand and a white label edition",
    },
  },
  pricing: {
    title: "Pricing",
    subtitle: "Every plan starts with a free trial. The price is per restaurant, per month.",
    monthly: "Monthly",
    yearly: "Yearly",
    perMonth: "/month",
    recommended: "Recommended",
    trial: "Free trial",
    trialDays: "days",
    contact: "Talk to us",
    choose: "Choose this plan",
    loading: "Loading the plans...",
    error: "The plans could not be loaded.",
    empty: "No plan is published yet.",
    custom: "Custom",
  },
  about: {
    title: "About RestroPro",
    subtitle: "We build the software we wished we had.",
    body:
      "RestroPro started in a restaurant that ran on two billing machines, a spreadsheet and a lot of shouting. Today it is a single platform used by restaurants, cloud kitchens and food businesses across the country.",
    valuesTitle: "What we believe",
    values: {
      honest: "Honest billing — no hidden charges on a receipt",
      fast: "Fast at the counter — a ticket in under a minute",
      owned: "Your data is yours — export it whenever you want",
      support: "Support from people who know restaurants",
    },
  },
  contact: {
    title: "Contact us",
    subtitle: "We answer within one working day.",
    name: "Your name",
    email: "E-mail",
    phone: "Phone",
    restaurant: "Restaurant name",
    message: "How can we help?",
    send: "Send the message",
    sent: "Thank you — we got your message.",
    failed: "The message could not be sent.",
  },
  legal: {
    title: "Legal",
    subtitle: "The boring but important part.",
    terms: {
      title: "Terms of service",
      body:
        "By using RestroPro you agree to use the service lawfully, to keep your credentials safe and to pay the invoices we send you. We keep the service available, we back up your data and we never sell it.",
    },
    privacy: {
      title: "Privacy policy",
      body:
        "We store what the service needs to work: your restaurant data, your staff data and your customers' data. We use it to run the service, to send the e-mails you asked for and to improve the product. You can ask for an export or a deletion at any time.",
    },
    cookies: {
      title: "Cookie policy",
      body:
        "We use a session cookie to keep you signed in and a small cookie to remember your language. We do not use advertising cookies. You can refuse the optional ones and still use the service.",
    },
  },
  cookie: {
    title: "We use cookies",
    body:
      "The session cookie keeps you signed in. The optional ones remember your language and help us understand how the site is used.",
    accept: "Accept",
    reject: "Only the necessary ones",
    settings: "Cookie settings",
  },
  footer: {
    rights: "All rights reserved.",
    product: "Product",
    company: "Company",
    legal: "Legal",
    builtWith: "Built for restaurants.",
  },
};

/**
 * Merge the marketing catalogue into an i18next instance.
 *
 * The catalogue is registered by the marketing layout itself, so the public
 * site never depends on the application router being loaded.
 *
 * @param {import("i18next").i18n} i18n
 */
export function registerMarketingTranslations(i18n) {
  if (!i18n || typeof i18n.addResourceBundle !== "function") return;

  const apply = () => {
    for (const lng of Object.keys(i18n.languages || {})) {
      i18n.addResourceBundle(lng, "translation", { marketing: marketingEn }, true, false);
      i18n.addResourceBundle(lng, MARKETING_NAMESPACE, marketingEn, true, false);
    }
  };

  apply();

  if (typeof i18n.on === "function") {
    i18n.on("loaded", apply);
    i18n.on("languageChanged", apply);
  }
}

/**
 * Translation hook of the marketing site.
 *
 * The global translation function wins; the local catalogue is the fallback.
 */
export function useMarketingTranslation() {
  const { t: globalT, i18n } = useTranslation();

  const t = useCallback(
    (key, values) => {
      const translated = globalT(`marketing.${key}`, values);
      if (translated && translated !== `marketing.${key}`) return translated;

      const path = key.split(".");
      let node = marketingEn;
      for (const part of path) {
        if (!node || typeof node !== "object") return key;
        node = node[part];
      }
      if (typeof node !== "string") return key;

      if (!values || typeof values !== "object") return node;
      return node.replace(/\{\{\s*([\w.]+)\s*\}\}/g, (match, token) =>
        values[token] === undefined || values[token] === null ? match : String(values[token])
      );
    },
    [globalT]
  );

  return useMemo(() => ({ t, i18n }), [t, i18n]);
}

export default useMarketingTranslation;
