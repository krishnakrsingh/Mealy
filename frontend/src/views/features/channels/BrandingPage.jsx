/**
 * Branding — the colour pack of the tenant.
 *
 * A pack (classic / ocean / forest / cream / ruby / sapphire) seeds the
 * palette: the primary, the secondary, the accent, the surface and the text
 * colours are all derived from it, so the register, the guest menu and the
 * receipts always look like the same restaurant.
 *
 * The page shows the contrast of every derived colour, because a palette that
 * cannot be read is not a palette.
 */

import React, { useMemo, useState } from "react";
import { IconCheck, IconPalette, IconX } from "@tabler/icons-react";
import Page from "../../../components/Page";
import { ErrorState, LoadingState } from "../../../components/ui";
import { iconStroke } from "../../../config/config";
import toast from "react-hot-toast";
import { useChannelsTranslation } from "../../../i18n/features/channels";
import { resetBranding, saveBranding, useBrandPacks, useBranding } from "./api";

/**
 * The relative luminance of a hex colour (WCAG 2.1).
 * @param {string} hex
 * @returns {number}
 */
export function relativeLuminance(hex) {
  const clean = String(hex || "").replace("#", "");
  if (clean.length !== 6) return 0;

  const channels = [0, 2, 4].map((offset) => {
    const value = parseInt(clean.slice(offset, offset + 2), 16) / 255;
    return value <= 0.03928 ? value / 12.92 : Math.pow((value + 0.055) / 1.055, 2.4);
  });

  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
}

/**
 * The contrast ratio of two colours (1 … 21).
 * @param {string} a
 * @param {string} b
 * @returns {number}
 */
export function contrastRatio(a, b) {
  const l1 = relativeLuminance(a);
  const l2 = relativeLuminance(b);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

/**
 * A colour swatch with its contrast against the surface.
 * @param {object} props
 */
function Swatch({ name, value, against, ratio }) {
  const passes = ratio >= 4.5;

  return (
    <div className="flex flex-col gap-1">
      <div
        className="flex h-16 items-center justify-center rounded-xl border border-restro-border-green text-sm font-bold"
        style={{ backgroundColor: value, color: against }}
      >
        {value}
      </div>
      <p className="text-xs font-semibold text-foreground">{name}</p>
      <p
        className={`flex items-center gap-1 text-xs ${
          passes ? "text-emerald-600" : "text-red-600"
        }`}
      >
        {passes ? (
          <IconCheck size={12} stroke={iconStroke} aria-hidden="true" />
        ) : (
          <IconX size={12} stroke={iconStroke} aria-hidden="true" />
        )}
        {ratio.toFixed(2)}:1
      </p>
    </div>
  );
}

export default function BrandingPage({ embedded = false }) {
  const { t } = useChannelsTranslation();
  const { data: packs, error, isLoading } = useBrandPacks();
  const { data: branding, mutate } = useBranding();

  const [packCode, setPackCode] = useState(null);
  const [customPrimary, setCustomPrimary] = useState("");
  const [busy, setBusy] = useState(false);

  const selectedPack = useMemo(
    () => packCode || branding?.pack_code || "classic",
    [packCode, branding]
  );

  const preview = useMemo(() => {
    const pack = packs.find((entry) => entry.code === selectedPack);
    if (!pack) return branding?.palette || null;
    // A custom colour is derived by the server, so the preview keeps the
    // palette that is currently saved until the change is stored.
    if (customPrimary.trim()) return branding?.palette || null;
    return pack.palette;
  }, [branding, customPrimary, packs, selectedPack]);

  const save = async () => {
    setBusy(true);
    try {
      await saveBranding({
        pack_code: selectedPack,
        custom_primary: customPrimary.trim() || null,
      });
      toast.success(t("channels.common.saved"));
      await mutate();
    } catch (err) {
      console.error(err);
      toast.error(err?.response?.data?.message || t("channels.common.error"));
    } finally {
      setBusy(false);
    }
  };

  const reset = async () => {
    setBusy(true);
    try {
      await resetBranding();
      setCustomPrimary("");
      setPackCode(null);
      toast.success(t("channels.common.saved"));
      await mutate();
    } catch (err) {
      console.error(err);
      toast.error(err?.response?.data?.message || t("channels.common.error"));
    } finally {
      setBusy(false);
    }
  };

  const palette = branding?.palette || preview;

  const body = (
    <>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight text-foreground">
            {t("channels.branding.title")}
          </h1>
          <p className="mt-1 text-sm text-restro-text">{t("channels.branding.subtitle")}</p>
        </div>
      </div>

      {isLoading ? (
        <LoadingState label={t("channels.common.loading")} />
      ) : error ? (
        <ErrorState
          title={t("channels.common.load_error")}
          description={error?.response?.data?.message || null}
          onRetry={mutate}
        />
      ) : (
        <div className="flex flex-col gap-6">
          <section aria-labelledby="brand-packs" className="flex flex-col gap-3">
            <h2 id="brand-packs" className="text-sm font-bold uppercase tracking-wider text-restro-text">
              {t("channels.branding.pack")}
            </h2>
            <div className="flex flex-wrap gap-3">
              {packs.map((pack) => {
                const isActive = pack.code === selectedPack;
                return (
                  <button
                    key={pack.code}
                    type="button"
                    aria-pressed={isActive}
                    onClick={() => setPackCode(pack.code)}
                    title={pack.description}
                    className={`flex items-center gap-3 rounded-2xl border px-4 py-3 text-left transition focus:outline-none focus-visible:ring-2 focus-visible:ring-restro-green motion-reduce:transition-none ${
                      isActive
                        ? "border-restro-green bg-restro-green-10"
                        : "border-restro-border-green bg-background hover:bg-restro-button-hover"
                    }`}
                  >
                    <span
                      aria-hidden="true"
                      className="h-8 w-8 rounded-full border border-restro-border-green"
                      style={{ backgroundColor: pack.primary }}
                    />
                    <span>
                      <span className="block text-sm font-bold text-foreground">{pack.name}</span>
                      <span className="block text-xs text-restro-text">{pack.primary}</span>
                    </span>
                  </button>
                );
              })}
            </div>
          </section>

          <label className="flex max-w-sm flex-col gap-1 text-sm font-semibold text-foreground">
            {t("channels.branding.custom_primary")}
            <input
              type="text"
              value={customPrimary}
              placeholder="#16a34a"
              onChange={(event) => setCustomPrimary(event.target.value)}
              className="rounded-xl border border-restro-border-green bg-background px-3 py-2 outline-none focus-visible:ring-2 focus-visible:ring-restro-green"
            />
            <span className="text-xs font-normal text-restro-text">
              {t("channels.branding.custom_primary_hint")}
            </span>
          </label>

          {palette ? (
            <section aria-labelledby="brand-palette" className="flex flex-col gap-3">
              <h2
                id="brand-palette"
                className="text-sm font-bold uppercase tracking-wider text-restro-text"
              >
                {t("channels.branding.palette")}
              </h2>
              <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
                <Swatch
                  name={t("channels.branding.text_on_surface")}
                  value={palette.text}
                  against={palette.surface}
                  ratio={contrastRatio(palette.text, palette.surface)}
                />
                <Swatch
                  name={t("channels.branding.button")}
                  value={palette.primary_action}
                  against={palette.on_primary}
                  ratio={contrastRatio(palette.on_primary, palette.primary_action)}
                />
                <Swatch
                  name={t("channels.branding.accent")}
                  value={palette.accent}
                  against={palette.on_accent}
                  ratio={contrastRatio(palette.on_accent, palette.accent)}
                />
                <Swatch
                  name={t("channels.branding.surface")}
                  value={palette.surface}
                  against={palette.text}
                  ratio={contrastRatio(palette.text, palette.surface)}
                />
              </div>
            </section>
          ) : null}

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={save}
              disabled={busy}
              className="inline-flex items-center gap-2 rounded-xl bg-restro-green px-4 py-2 text-sm font-bold text-white transition hover:bg-restro-green-button-hover focus:outline-none focus-visible:ring-2 focus-visible:ring-restro-green disabled:opacity-50"
            >
              <IconPalette size={18} stroke={iconStroke} aria-hidden="true" />
              {t("channels.branding.save")}
            </button>
            <button
              type="button"
              onClick={reset}
              disabled={busy}
              className="rounded-xl border border-restro-border-green px-4 py-2 text-sm font-semibold text-restro-text transition hover:bg-restro-button-hover focus:outline-none focus-visible:ring-2 focus-visible:ring-restro-green disabled:opacity-50"
            >
              {t("channels.branding.reset")}
            </button>
          </div>
        </div>
      )}
    </>
  );

  if (embedded) return body;
  return <Page className="px-4 py-3">{body}</Page>;
}
