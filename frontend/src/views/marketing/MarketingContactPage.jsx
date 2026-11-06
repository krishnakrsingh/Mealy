import React, { useState } from "react";
import toast from "react-hot-toast";
import Seo from "../../components/marketing/Seo";
import ApiClient from "../../helpers/ApiClient";
import { MARKETING_ROUTES, useMarketingTranslation } from "../../components/marketing";

/**
 * The contact page of the public marketing site.
 *
 * The message is sent through the in-app support desk of the platform
 * (`POST /api/v1/support/conversations`) as a platform conversation, so it
 * never disappears into an unattended mailbox.
 */
export default function MarketingContactPage() {
  const { t } = useMarketingTranslation();
  const [form, setForm] = useState({
    name: "",
    email: "",
    phone: "",
    restaurant: "",
    message: "",
  });
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);

  const update = (field) => (event) =>
    setForm((current) => ({ ...current, [field]: event.target.value }));

  const submit = async (event) => {
    event.preventDefault();
    if (!form.message.trim()) {
      toast.error(t("contact.message"));
      return;
    }
    setBusy(true);
    try {
      await ApiClient.post("/support/contact", {
        name: form.name,
        email: form.email,
        phone: form.phone,
        restaurant: form.restaurant,
        message: form.message,
      });
      setSent(true);
      setForm({ name: "", email: "", phone: "", restaurant: "", message: "" });
      toast.success(t("contact.sent"));
    } catch (error) {
      console.error(error);
      toast.error(error?.response?.data?.message || t("contact.failed"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Seo
        title={t("contact.title")}
        description={t("contact.subtitle")}
        path={MARKETING_ROUTES.contact}
      />

      <section className="mx-auto max-w-3xl px-4 py-16 md:px-8">
        <h1 className="text-center text-3xl font-bold text-restro-text md:text-4xl">
          {t("contact.title")}
        </h1>
        <p className="mx-auto mt-3 max-w-2xl text-center text-restro-gray">
          {t("contact.subtitle")}
        </p>

        <form onSubmit={submit} className="mt-10 space-y-4">
          <div className="grid gap-4 md:grid-cols-2">
            <label className="block">
              <span className="text-sm text-restro-gray">{t("contact.name")}</span>
              <input
                type="text"
                value={form.name}
                onChange={update("name")}
                className="mt-1 w-full rounded-lg border border-restro-border-green px-4 py-2 text-restro-text"
              />
            </label>
            <label className="block">
              <span className="text-sm text-restro-gray">{t("contact.email")}</span>
              <input
                type="email"
                value={form.email}
                onChange={update("email")}
                className="mt-1 w-full rounded-lg border border-restro-border-green px-4 py-2 text-restro-text"
              />
            </label>
            <label className="block">
              <span className="text-sm text-restro-gray">{t("contact.phone")}</span>
              <input
                type="tel"
                value={form.phone}
                onChange={update("phone")}
                className="mt-1 w-full rounded-lg border border-restro-border-green px-4 py-2 text-restro-text"
              />
            </label>
            <label className="block">
              <span className="text-sm text-restro-gray">{t("contact.restaurant")}</span>
              <input
                type="text"
                value={form.restaurant}
                onChange={update("restaurant")}
                className="mt-1 w-full rounded-lg border border-restro-border-green px-4 py-2 text-restro-text"
              />
            </label>
          </div>

          <label className="block">
            <span className="text-sm text-restro-gray">{t("contact.message")}</span>
            <textarea
              rows={6}
              value={form.message}
              onChange={update("message")}
              className="mt-1 w-full rounded-lg border border-restro-border-green px-4 py-2 text-restro-text"
            />
          </label>

          <button
            type="submit"
            disabled={busy}
            className="rounded-lg bg-restro-green px-6 py-3 font-medium text-white transition hover:bg-restro-green-button-hover disabled:opacity-60"
          >
            {busy ? t("pricing.loading") : t("contact.send")}
          </button>

          {sent ? (
            <p className="rounded-xl border border-restro-border-green p-4 text-sm text-restro-green">
              {t("contact.sent")}
            </p>
          ) : null}
        </form>
      </section>
    </>
  );
}
