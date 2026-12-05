import React, { useState } from "react";
import { IconBuildingStore, IconChevronDown } from "@tabler/icons-react";
import toast from "react-hot-toast";
import { usePlatformTranslation } from "../../../i18n/features/platform";
import { switchAccountTenant, useAccount } from "./api";
import { saveUserDetailsInLocalStorage } from "../../../helpers/UserDetails";

/**
 * The account switcher.
 *
 * One account can own many companies. The dropdown lists them and switching
 * changes the ACTIVE tenant of the JWT — the user stays signed in.
 */
export default function AccountSwitcher({ className = "" }) {
  const { t } = usePlatformTranslation();
  const { data, error, mutate } = useAccount();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  if (error) return null;

  const companies = data?.companies || [];
  const activeTenantId = data?.activeTenantId;
  const active = companies.find((company) => company.tenantId === activeTenantId) || companies[0];

  const choose = async (tenantId) => {
    setOpen(false);
    if (!tenantId || tenantId === activeTenantId) return;
    setBusy(true);
    try {
      const response = await switchAccountTenant(tenantId);
      const result = response?.data;
      if (result?.mode === "staff" && result.user) {
        // An explicit account -> staff delegation: the server replaced the
        // account cookies with a staff session. Cache that identity and let
        // the dashboard index resolve the correct role workspace.
        const staff = result.user;
        let planFeatures = [];
        try {
          planFeatures = Array.isArray(staff.features)
            ? staff.features
            : JSON.parse(staff.features || "[]");
        } catch {
          planFeatures = [];
        }
        saveUserDetailsInLocalStorage({
          ...staff,
          planFeatures,
          features_description: staff.features_description || null,
        });
        toast.success(t("account.switched"));
        if (typeof window !== "undefined") window.location.assign("/dashboard");
        return;
      }
      toast.success(t("account.switched"));
      await mutate();
      // The whole application reads the tenant from the session, so a reload
      // is the safest way to apply the new active company.
      if (typeof window !== "undefined") window.location.reload();
    } catch (err) {
      console.error(err);
      toast.error(err?.response?.data?.message || t("common.somethingWentWrong"));
    } finally {
      setBusy(false);
    }
  };

  if (!companies.length) return null;

  return (
    <div className={`relative ${className}`}>
      <button
        type="button"
        onClick={() => setOpen((current) => !current)}
        disabled={busy}
        className="flex w-full items-center gap-2 rounded-lg border border-restro-border-green px-3 py-2 text-sm text-restro-text transition hover:bg-restro-button-hover disabled:opacity-60"
      >
        <IconBuildingStore size={16} className="shrink-0 text-restro-green" />
        <span className="truncate">{active?.name || t("account.current")}</span>
        <IconChevronDown size={14} className="ml-auto shrink-0" />
      </button>

      {open ? (
        <div className="absolute z-50 mt-1 w-full overflow-hidden rounded-lg border border-restro-border-green bg-restro-card-bg shadow-lg">
          <p className="px-3 py-2 text-xs uppercase tracking-wide text-restro-gray">
            {t("account.myCompanies")}
          </p>
          <ul>
            {companies.map((company) => (
              <li key={company.tenantId}>
                <button
                  type="button"
                  onClick={() => choose(company.tenantId)}
                  className={`flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-sm transition hover:bg-restro-button-hover ${
                    company.tenantId === activeTenantId ? "text-restro-green" : "text-restro-text"
                  }`}
                >
                  <span className="truncate">{company.name}</span>
                  <span className="shrink-0 text-xs text-restro-gray">
                    {company.isOwner
                      ? t("account.owner")
                      : company.role === "admin"
                        ? t("account.admin")
                        : t("account.member")}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
