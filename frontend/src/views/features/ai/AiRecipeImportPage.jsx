import React, { useState } from "react";
import SectionTabs from "../../../components/ui/SectionTabs";
import { HUB_TABS } from "../../../config/hubTabs";
import Page from "../../../components/Page";
import toast from "react-hot-toast";
import { IconAlertTriangle, IconChefHat, IconLoader2, IconRobot } from "@tabler/icons-react";
import { iconStroke } from "../../../config/config";
import { useAiTranslation } from "../../../i18n/features/ai";
import { commitAiImport, errorMessage, importRecipePhoto } from "./api";
import { Card, EmptyState, ErrorState, Field, LoadingState, SimpleTable, StatusBadge } from "./ui";

/** Read a file as a base64 string (without the data-url prefix). */
function readAsBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || "");
      resolve(result.includes(",") ? result.split(",")[1] : result);
    };
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

export default function AiRecipeImportPage() {
  const { t } = useAiTranslation();
  const [file, setFile] = useState(null);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState(null);
  const [proposals, setProposals] = useState([]);
  const [stagedId, setStagedId] = useState(null);
  const [selected, setSelected] = useState({});

  const handleExtract = async () => {
    if (!file) return;
    setIsLoading(true);
    setError(null);

    try {
      const base64 = await readAsBase64(file);
      const response = await importRecipePhoto({
        image_base64: base64,
        mime_type: file.type || "image/jpeg",
        filename: file.name,
      });

      const list = response.data.proposals || [];
      setProposals(list);
      setStagedId(response.data.stagedId || null);
      setSelected(
        list.reduce((accumulator, proposal, index) => {
          accumulator[index] = Boolean(proposal.inventory_item_id);
          return accumulator;
        }, {})
      );
    } catch (requestError) {
      setError(errorMessage(requestError, t("ai.import.error")));
      toast.error(errorMessage(requestError, t("ai.import.error")));
    } finally {
      setIsLoading(false);
    }
  };

  const handleCommit = async () => {
    setIsLoading(true);

    try {
      const records = proposals
        .map((proposal, index) => ({
          values: {
            ...proposal,
            menu_item_id: proposal.menu_item_id || null,
            inventory_item_id: selected[index] ? proposal.inventory_item_id : null,
          },
          issues: [],
          valid: Boolean(selected[index] && proposal.inventory_item_id),
        }))
        .filter((record) => record.valid);

      if (!records.length) {
        toast.error(t("ai.import.empty"));
        return;
      }

      await commitAiImport({ kind: "recipe", staged_id: stagedId, records });
      toast.success(t("ai.import.committed"));
      setProposals([]);
      setStagedId(null);
    } catch (requestError) {
      toast.error(errorMessage(requestError, t("ai.import.error")));
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <Page className="px-8 py-6">
      <SectionTabs tabs={HUB_TABS.ai} />
      <div>
        <h3 className="text-3xl font-light text-mealy-text">{t("ai.import.recipePhoto")}</h3>
        <p className="mt-1 text-sm text-mealy-gray">{t("ai.import.subtitle")}</p>
      </div>

      <Card className="mt-6">
        <div className="flex flex-col gap-4">
          <Field label={t("ai.import.upload")}>
            <input
              type="file"
              accept="image/*"
              className="file-input file-input-bordered file-input-sm w-full bg-transparent"
              onChange={(event) => setFile(event.target.files?.[0] || null)}
            />
          </Field>
          <p className="text-xs text-mealy-gray">{t("ai.import.imageNotice")}</p>
          <button
            type="button"
            disabled={!file || isLoading}
            onClick={handleExtract}
            className="inline-flex w-fit items-center gap-2 rounded-lg bg-mealy-green px-4 py-2 text-sm font-bold text-white disabled:opacity-50"
          >
            {isLoading ? (
              <IconLoader2 className="animate-spin" size={16} stroke={iconStroke} />
            ) : (
              <IconChefHat size={16} stroke={iconStroke} />
            )}
            {t("ai.import.extract")}
          </button>
        </div>
      </Card>

      {isLoading && <LoadingState label={t("ai.import.extracting")} />}

      {!isLoading && error && <ErrorState message={error} />}

      {!isLoading && !error && proposals.length > 0 && (
        <Card
          className="mt-6"
          title={t("ai.import.preview")}
          subtitle={t("ai.import.previewHint")}
          actions={
            <button
              type="button"
              disabled={isLoading}
              onClick={handleCommit}
              className="inline-flex items-center gap-2 rounded-lg bg-mealy-green px-3 py-2 text-sm font-bold text-white disabled:opacity-50"
            >
              {isLoading ? (
                <IconLoader2 className="animate-spin" size={16} stroke={iconStroke} />
              ) : (
                <IconRobot size={16} stroke={iconStroke} />
              )}
              {t("ai.import.commit")}
            </button>
          }
        >
          <SimpleTable
            columns={[
              { key: "dish", label: t("ai.import.dishName") },
              { key: "ingredient", label: t("ai.import.ingredient") },
              { key: "quantity", label: t("ai.import.quantity") },
              { key: "unit", label: t("ai.import.unit") },
              {
                key: "match",
                label: t("ai.import.matchedItem"),
                render: (row) =>
                  row.inventory_item_title ? (
                    <span className="flex items-center gap-2">
                      {row.inventory_item_title}
                      <StatusBadge value={row.match_method} />
                    </span>
                  ) : (
                    <span className="text-mealy-text">{t("ai.import.noMatch")}</span>
                  ),
              },
              {
                key: "confidence",
                label: t("ai.import.confidence"),
                render: (row) => `${Math.round(Number(row.confidence || 0) * 100)}%`,
              },
              {
                key: "include",
                label: t("ai.common.actions"),
                render: (row, index) => (
                  <input
                    type="checkbox"
                    className="checkbox checkbox-sm"
                    checked={Boolean(selected[index])}
                    disabled={!row.inventory_item_id}
                    onChange={(event) =>
                      setSelected({ ...selected, [index]: event.target.checked })
                    }
                  />
                ),
              },
            ]}
            rows={proposals}
            emptyMessage={t("ai.import.empty")}
          />
        </Card>
      )}

      {!isLoading && !error && !proposals.length && <EmptyState message={t("ai.import.empty")} />}

      <p className="mt-6 flex items-center gap-2 text-xs text-mealy-gray">
        <IconAlertTriangle size={14} stroke={iconStroke} />
        {t("ai.import.imageNotice")}
      </p>
    </Page>
  );
}
