import React from "react";
import { useAccountingTranslation } from "../../../i18n/features/accounting";
import { useAgedReceivables } from "./api";
import AgeingPanel from "./AgeingPanel";

export default function AgedReceivablesPage() {
  const { t } = useAccountingTranslation();
  return <AgeingPanel title={t("accounting.reports.agedReceivables")} hook={useAgedReceivables} partyLabel={t("accounting.payments.party")} />;
}
