import React from "react";
import { useAccountingTranslation } from "../../../i18n/features/accounting";
import { useAgedPayables } from "./api";
import AgeingPanel from "./AgeingPanel";

export default function AgedPayablesPage() {
  const { t } = useAccountingTranslation();
  return <AgeingPanel title={t("accounting.reports.agedPayables")} hook={useAgedPayables} partyLabel={t("accounting.payments.party")} />;
}
