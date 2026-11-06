import React, { useState } from "react";
import { IconAlertTriangle, IconInfoCircle, IconX } from "@tabler/icons-react";
import { iconStroke } from "../../config/config";
import { useAiTranslation } from "../../i18n/features/ai";

/**
 * The smart-warning banner.
 *
 * It shows one warning raised by the rules engine. The banner never blocks the
 * screen: a warning is information, not a modal.
 */
export default function AiWarningBanner({ warning, onDismiss, onAcknowledge }) {
  const { t } = useAiTranslation();
  const [dismissed, setDismissed] = useState(false);

  if (!warning || dismissed) return null;

  const severity = String(warning.severity || "warning").toLowerCase();
  const tone =
    {
      critical: "border-red-200 bg-red-50 text-red-700",
      warning: "border-amber-200 bg-amber-50 text-amber-800",
      info: "border-sky-200 bg-sky-50 text-sky-800",
    }[severity] || "border-amber-200 bg-amber-50 text-amber-800";

  const Icon = severity === "info" ? IconInfoCircle : IconAlertTriangle;

  return (
    <div className={`flex items-start gap-3 rounded-xl border px-4 py-3 ${tone}`}>
      <Icon size={20} stroke={iconStroke} className="mt-0.5 shrink-0" />
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold">{warning.message || warning.rule_code}</p>
        {warning.rule_code && (
          <p className="mt-0.5 text-[11px] opacity-80">{warning.rule_code}</p>
        )}
      </div>
      {onAcknowledge && (
        <button
          type="button"
          onClick={() => onAcknowledge(warning)}
          className="rounded-lg border border-current/30 px-2 py-1 text-xs font-semibold"
        >
          {t("ai.warnings.acknowledge")}
        </button>
      )}
      <button
        type="button"
        onClick={() => {
          setDismissed(true);
          if (onDismiss) onDismiss(warning);
        }}
        title={t("ai.warnings.dismiss")}
        className="rounded-md p-1 opacity-70"
      >
        <IconX size={16} stroke={iconStroke} />
      </button>
    </div>
  );
}
