import React, { useMemo, useRef, useState } from "react";
import Page from "../../../components/Page";
import toast from "react-hot-toast";
import {
  IconDownload,
  IconFile,
  IconFolder,
  IconSearch,
  IconStar,
  IconStarFilled,
  IconTrash,
  IconUpload,
} from "@tabler/icons-react";
import { iconStroke } from "../../../config/config";
import { useDataOpsTranslation } from "../../../i18n/features/dataops";
import {
  bulkFiles,
  deleteFile,
  fileDownloadUrl,
  filePreviewUrl,
  moveFile,
  purgeFile,
  restoreFile,
  setFileTags,
  starFile,
  uploadFile,
  useFileFolders,
  useFiles,
  useStorageUsage,
} from "./api";
import { Card, EmptyState, ErrorState, Field, formatBytes, LoadingState, SimpleTable } from "./ui";

export default function FileManagerPage() {
  const { t } = useDataOpsTranslation();
  const inputRef = useRef(null);

  const [folder, setFolder] = useState("");
  const [search, setSearch] = useState("");
  const [starred, setStarred] = useState(false);
  const [selected, setSelected] = useState([]);
  const [busy, setBusy] = useState(false);

  const { data: files, error, isLoading, mutate } = useFiles({
    folder,
    search,
    starred,
    perPage: 100,
  });
  const { data: folders } = useFileFolders();
  const { data: usage } = useStorageUsage();

  const toggleSelection = (id) => {
    setSelected((current) =>
      current.includes(id) ? current.filter((item) => item !== id) : [...current, id]
    );
  };

  const handleUpload = async (event) => {
    const filesToUpload = Array.from(event.target.files || []);
    if (!filesToUpload.length) {
      toast.error(t("dataops.files.noFile"));
      return;
    }

    setBusy(true);
    try {
      for (const file of filesToUpload) {
        const formData = new FormData();
        formData.append("file", file);
        formData.append("folder", folder || "");
        await uploadFile(formData);
      }
      await mutate();
      toast.success(t("dataops.files.uploaded"));
    } catch (requestError) {
      console.error(requestError);
      toast.error(requestError?.response?.data?.message || t("dataops.common.error"));
    } finally {
      setBusy(false);
      if (inputRef.current) inputRef.current.value = "";
    }
  };

  const handleStar = async (row) => {
    try {
      await starFile(row.id, !row.starred);
      await mutate();
    } catch (requestError) {
      console.error(requestError);
      toast.error(t("dataops.common.error"));
    }
  };

  const handleDelete = async (row) => {
    try {
      await deleteFile(row.id);
      await mutate();
      toast.success(t("dataops.files.deleted"));
    } catch (requestError) {
      console.error(requestError);
      toast.error(t("dataops.common.error"));
    }
  };

  const handleRestore = async (row) => {
    try {
      await restoreFile(row.id);
      await mutate();
      toast.success(t("dataops.files.restored"));
    } catch (requestError) {
      console.error(requestError);
      toast.error(t("dataops.common.error"));
    }
  };

  const handlePurge = async (row) => {
    try {
      await purgeFile(row.id);
      await mutate();
      toast.success(t("dataops.files.purged"));
    } catch (requestError) {
      console.error(requestError);
      toast.error(t("dataops.common.error"));
    }
  };

  const handleMove = async (folderName) => {
    if (!selected.length) {
      toast.error(t("dataops.files.noFile"));
      return;
    }
    try {
      await bulkFiles({ action: "move", ids: selected, folder: folderName });
      await mutate();
      setSelected([]);
    } catch (requestError) {
      console.error(requestError);
      toast.error(t("dataops.common.error"));
    }
  };

  const handleTag = async (tag) => {
    if (!selected.length || !tag) {
      toast.error(t("dataops.files.noFile"));
      return;
    }
    try {
      await bulkFiles({ action: "tag", ids: selected, tag });
      await mutate();
      toast.success(t("dataops.files.tagAdded"));
    } catch (requestError) {
      console.error(requestError);
      toast.error(t("dataops.common.error"));
    }
  };

  const columns = useMemo(
    () => [
      {
        key: "select",
        label: "",
        render: (row) => (
          <input
            type="checkbox"
            className="checkbox checkbox-sm"
            checked={selected.includes(row.id)}
            onChange={() => toggleSelection(row.id)}
          />
        ),
      },
      {
        key: "name",
        label: t("dataops.common.name"),
        render: (row) => (
          <span className="flex items-center gap-2">
            <IconFile stroke={iconStroke} size={16} />
            {row.name}
            {Number(row.version) > 1 ? (
              <span className="badge badge-ghost badge-sm">v{row.version}</span>
            ) : null}
          </span>
        ),
      },
      { key: "folder", label: t("dataops.common.folder") },
      { key: "size", label: t("dataops.common.size"), render: (row) => formatBytes(row.size) },
      { key: "mime", label: t("dataops.common.type") },
      {
        key: "tags",
        label: t("dataops.common.tags"),
        render: (row) => (row.tags || "").split(",").filter(Boolean).join(", ") || "—",
      },
      {
        key: "actions",
        label: t("dataops.common.actions"),
        render: (row) => (
          <div className="flex items-center gap-1">
            <button
              type="button"
              className="btn btn-ghost btn-xs"
              title={t("dataops.files.star")}
              onClick={() => handleStar(row)}
            >
              {row.starred ? (
                <IconStarFilled stroke={iconStroke} size={16} className="text-amber-500" />
              ) : (
                <IconStar stroke={iconStroke} size={16} />
              )}
            </button>
            <a
              className="btn btn-ghost btn-xs"
              href={filePreviewUrl(row.id)}
              target="_blank"
              rel="noreferrer"
              title={t("dataops.files.preview")}
            >
              <IconFolder stroke={iconStroke} size={16} />
            </a>
            <a
              className="btn btn-ghost btn-xs"
              href={fileDownloadUrl(row.id)}
              title={t("dataops.files.download")}
            >
              <IconDownload stroke={iconStroke} size={16} />
            </a>
            {row.deleted_at ? (
              <button
                type="button"
                className="btn btn-ghost btn-xs"
                onClick={() => handleRestore(row)}
                title={t("dataops.files.restore")}
              >
                {t("dataops.files.restore")}
              </button>
            ) : (
              <button
                type="button"
                className="btn btn-ghost btn-xs"
                onClick={() => handleDelete(row)}
                title={t("dataops.files.delete")}
              >
                <IconTrash stroke={iconStroke} size={16} />
              </button>
            )}
          </div>
        ),
      },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [selected, t]
  );

  if (isLoading) return <LoadingState label={t("dataops.common.loading")} />;
  if (error) {
    return (
      <ErrorState
        message={t("dataops.common.loadingError")}
        onRetry={() => window.location.reload()}
      />
    );
  }

  return (
    <Page>
      <div className="flex flex-col gap-2 md:flex-row md:items-center md:justify-between">
        <div>
          <h1 className="text-xl font-bold text-foreground">{t("dataops.files.title")}</h1>
          <p className="mt-1 text-sm text-restro-text">{t("dataops.files.subtitle")}</p>
        </div>
        <div className="flex items-center gap-2">
          {usage ? (
            <span className="text-xs text-restro-text">
              {t("dataops.files.usageOf")}: {formatBytes(usage.bytes)}
            </span>
          ) : null}
          <input
            ref={inputRef}
            type="file"
            multiple
            className="hidden"
            onChange={handleUpload}
          />
          <button
            type="button"
            className="btn btn-sm bg-restro-green text-white hover:bg-restro-green-dark"
            onClick={() => inputRef.current?.click()}
            disabled={busy}
          >
            <IconUpload stroke={iconStroke} size={16} /> {t("dataops.files.upload")}
          </button>
        </div>
      </div>

      <div className="mt-5 grid gap-4 md:grid-cols-3">
        <Field label={t("dataops.common.search")}>
          <div className="join w-full">
            <input
              className="input input-bordered input-sm join-item w-full"
              value={search}
              placeholder={t("dataops.files.search")}
              onChange={(event) => setSearch(event.target.value)}
            />
            <button type="button" className="btn join-item btn-sm">
              <IconSearch stroke={iconStroke} size={16} />
            </button>
          </div>
        </Field>

        <Field label={t("dataops.files.folders")}>
          <select
            className="select select-bordered select-sm w-full"
            value={folder}
            onChange={(event) => setFolder(event.target.value)}
          >
            <option value="">{t("dataops.common.all")}</option>
            {(folders || []).map((item) => (
              <option key={item.folder || "root"} value={item.folder}>
                {item.folder || "/"} ({item.count})
              </option>
            ))}
          </select>
        </Field>

        <Field label={t("dataops.common.filter")}>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              className="checkbox checkbox-sm"
              checked={starred}
              onChange={(event) => setStarred(event.target.checked)}
            />
            {t("dataops.files.starred")}
          </label>
        </Field>
      </div>

      {selected.length > 0 && (
        <Card className="mt-4" title={`${t("dataops.files.bulk")} (${selected.length})`}>
          <div className="flex flex-wrap items-end gap-3">
            <Field label={t("dataops.files.move")}>
              <select
                className="select select-bordered select-sm"
                defaultValue=""
                onChange={(event) => {
                  if (event.target.value) handleMove(event.target.value);
                }}
              >
                <option value="">—</option>
                {(folders || []).map((item) => (
                  <option key={item.folder || "root"} value={item.folder}>
                    {item.folder || "/"}
                  </option>
                ))}
              </select>
            </Field>
            <Field label={t("dataops.common.tags")}>
              <input
                type="text"
                className="input input-bordered input-sm"
                placeholder={t("dataops.common.tags")}
                onKeyDown={(event) => {
                  if (event.key === "Enter") handleTag(event.target.value);
                }}
              />
            </Field>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => bulkFiles({ action: "star", ids: selected }).then(() => mutate())}
            >
              {t("dataops.files.star")}
            </button>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => bulkFiles({ action: "delete", ids: selected }).then(() => mutate())}
            >
              {t("dataops.common.delete")}
            </button>
          </div>
        </Card>
      )}

      <Card className="mt-4">
        {files.length ? (
          <SimpleTable columns={columns} rows={files} />
        ) : (
          <EmptyState message={t("dataops.files.empty")} />
        )}
      </Card>
    </Page>
  );
}
