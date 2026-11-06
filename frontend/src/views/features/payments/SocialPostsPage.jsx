import React, { useState } from "react";
import { useTranslation } from "react-i18next";
import useSWR from "swr";
import { toast } from "react-hot-toast";
import { IconTrash } from "@tabler/icons-react";
import Page from "../../../components/Page";
import "../../../i18n/features/payments";
import { socialApi, errorMessage, fetcher } from "./api";
import {
  Card,
  DangerButton,
  EmptyState,
  ErrorState,
  Field,
  GhostButton,
  LoadingState,
  PrimaryButton,
  inputClass,
} from "./ui";

const EMPTY_POST = {
  caption: "",
  image_url: "",
  scheduled_at: "",
  integration_id: "",
};

const STATUS_BADGES = {
  draft: "badge-ghost",
  scheduled: "badge-info",
  publishing: "badge-warning",
  published: "badge-success",
  failed: "badge-error",
};

export default function SocialPostsPage() {
  const { t } = useTranslation("payments");

  const { data, error, isLoading, mutate } = useSWR("/social/posts", fetcher);
  const { data: integrationsData, mutate: mutateIntegrations } = useSWR(
    "/social/integrations",
    fetcher
  );

  const [form, setForm] = useState(EMPTY_POST);
  const [editingId, setEditingId] = useState(null);
  const [saving, setSaving] = useState(false);

  const posts = data?.data || [];
  const integrations = integrationsData?.data || [];

  const set = (key) => (event) => {
    const target = event?.target;
    const value = target?.type === "checkbox" ? target.checked : target?.value;
    setForm((current) => ({ ...current, [key]: value }));
  };

  const onSubmit = async (event) => {
    event.preventDefault();
    if (!form.caption?.trim()) {
      toast.error(t("common.required"));
      return;
    }
    setSaving(true);
    try {
      const payload = {
        ...form,
        integration_id: form.integration_id ? Number(form.integration_id) : null,
        scheduled_at: form.scheduled_at || null,
      };
      if (editingId) {
        await socialApi.updatePost(editingId, payload);
      } else {
        await socialApi.createPost(payload);
      }
      toast.success(t("social_posts.saved"));
      setForm(EMPTY_POST);
      setEditingId(null);
      mutate();
    } catch (err) {
      toast.error(errorMessage(err, t("common.error")));
    } finally {
      setSaving(false);
    }
  };

  const onDelete = async (id) => {
    try {
      await socialApi.removePost(id);
      toast.success(t("social_posts.deleted"));
      mutate();
    } catch (err) {
      toast.error(errorMessage(err, t("common.error")));
    }
  };

  const onPublish = async () => {
    try {
      const res = await socialApi.publishDue();
      const result = res.data?.data || {};
      toast.success(`${t("social_posts.publish_now")}: ${result.published || 0}`);
      mutate();
      mutateIntegrations();
    } catch (err) {
      toast.error(errorMessage(err, t("common.error")));
    }
  };

  if (isLoading) return <Page><LoadingState label={t("common.loading")} /></Page>;
  if (error) {
    return (
      <Page>
        <ErrorState label={t("common.error")} onRetry={() => mutate()} />
      </Page>
    );
  }

  return (
    <Page>
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-2xl text-restro-text">{t("social_posts.title")}</h3>
          <p className="text-sm text-gray-500">{t("social_posts.subtitle")}</p>
        </div>
        <PrimaryButton type="button" onClick={onPublish}>
          {t("social_posts.publish_now")}
        </PrimaryButton>
      </div>

      <Card title={editingId ? t("common.edit") : t("common.create")}>
        <form onSubmit={onSubmit} className="grid gap-4 md:grid-cols-2">
          <div className="md:col-span-2">
            <Field label={t("common.caption")}>
              <textarea
                className={`${inputClass} min-h-[120px]`}
                value={form.caption}
                onChange={set("caption")}
              />
            </Field>
          </div>
          <Field label={t("social_posts.image")}>
            <input className={inputClass} value={form.image_url} onChange={set("image_url")} />
          </Field>
          <Field label={t("common.integration")}>
            <select
              className={inputClass}
              value={form.integration_id}
              onChange={set("integration_id")}
            >
              <option value="">—</option>
              {integrations.map((integration) => (
                <option key={integration.id} value={integration.id}>
                  {integration.account_name || integration.account_id} ({integration.channel})
                </option>
              ))}
            </select>
          </Field>
          <Field label={t("social_posts.schedule")}>
            <input
              className={inputClass}
              type="datetime-local"
              value={form.scheduled_at}
              onChange={set("scheduled_at")}
            />
          </Field>

          <div className="flex gap-2 md:col-span-2">
            <PrimaryButton type="submit" disabled={saving}>
              {saving ? t("common.loading") : t("common.save")}
            </PrimaryButton>
            {editingId ? (
              <GhostButton
                type="button"
                onClick={() => {
                  setForm(EMPTY_POST);
                  setEditingId(null);
                }}
              >
                {t("common.cancel")}
              </GhostButton>
            ) : null}
          </div>
        </form>
      </Card>

      <Card title={t("social_posts.title")}>
        {posts.length === 0 ? (
          <EmptyState label={t("social_posts.empty")} />
        ) : (
          <div className="overflow-x-auto">
            <table className="table table-sm w-full">
              <thead>
                <tr>
                  <th>{t("common.caption")}</th>
                  <th>{t("common.channel")}</th>
                  <th>{t("common.scheduled")}</th>
                  <th>{t("common.status")}</th>
                  <th>{t("social_posts.result")}</th>
                  <th>{t("common.actions")}</th>
                </tr>
              </thead>
              <tbody>
                {posts.map((post) => (
                  <tr key={post.id}>
                    <td className="max-w-xs truncate">{post.caption}</td>
                    <td>{post.channel || "-"}</td>
                    <td>{post.scheduled_at || "-"}</td>
                    <td>
                      <span className={`badge badge-sm ${STATUS_BADGES[post.status] || "badge-ghost"}`}>
                        {post.status}
                      </span>
                    </td>
                    <td className="max-w-xs truncate text-xs text-gray-500">
                      {post.error_message || "-"}
                    </td>
                    <td className="flex gap-2">
                      <GhostButton
                        type="button"
                        onClick={() => {
                          setEditingId(post.id);
                          setForm({
                            ...EMPTY_POST,
                            ...post,
                            integration_id: post.integration_id ? String(post.integration_id) : "",
                            scheduled_at: post.scheduled_at ? String(post.scheduled_at).slice(0, 16) : "",
                          });
                        }}
                      >
                        {t("common.edit")}
                      </GhostButton>
                      <DangerButton type="button" onClick={() => onDelete(post.id)}>
                        <IconTrash size={16} />
                      </DangerButton>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </Page>
  );
}
