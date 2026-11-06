/**
 * Delivery banners — the guest-menu carousel banners: image, placement, date
 * window, sort order and the active switch.
 */

import React, { useState } from "react";
import Page from "../../../components/Page";
import {
  IconPencil,
  IconPlus,
  IconRefresh,
  IconTrash,
  IconUpload,
} from "@tabler/icons-react";
import { API, API_IMAGES_BASE_URL, iconStroke } from "../../../config/config";
import toast from "react-hot-toast";
import { useOutlets } from "../core/api";
import {
  createDeliveryBanner,
  deleteDeliveryBanner,
  updateDeliveryBanner,
  uploadBannerImage,
  useDeliveryBanners,
} from "./api";
import { Modal, StateBlock, StatusBadge } from "./ui";

const POSITIONS = ["top", "bottom", "hero"];

const API_ORIGIN = String(API_IMAGES_BASE_URL || API || "")
  .replace(/\/api\/v1\/?$/, "")
  .replace(/\/+$/, "");

const EMPTY_FORM = {
  title: "",
  image_url: "",
  link_url: "",
  position: "top",
  sort_order: 100,
  starts_at: "",
  ends_at: "",
  is_active: true,
  outlet_id: "",
};

function fileUrl(fileId) {
  return `${API_ORIGIN}/api/v1/files/${fileId}/download`;
}

function resolveImage(url) {
  if (!url) return "";
  if (/^https?:\/\//i.test(url) || url.startsWith("data:")) return url;
  return `${API_ORIGIN}${url.startsWith("/") ? "" : "/"}${url}`;
}

function toInputValue(value) {
  if (!value) return "";
  return String(value).replace(" ", "T").slice(0, 16);
}

function fromInputValue(value) {
  if (!value) return null;
  return `${value.replace("T", " ")}:00`;
}

function formatWindow(banner) {
  const start = banner.starts_at ? new Date(banner.starts_at).toLocaleString() : null;
  const end = banner.ends_at ? new Date(banner.ends_at).toLocaleString() : null;
  if (start && end) return `${start} → ${end}`;
  if (start) return `From ${start}`;
  if (end) return `Until ${end}`;
  return "Always on";
}

function bannerState(banner) {
  const now = Date.now();
  if (!Number(banner.is_active)) return { label: "Paused", tone: "badge-ghost" };
  if (banner.starts_at && new Date(banner.starts_at).getTime() > now) {
    return { label: "Scheduled", tone: "badge-warning" };
  }
  if (banner.ends_at && new Date(banner.ends_at).getTime() < now) {
    return { label: "Expired", tone: "badge-ghost" };
  }
  return { label: "Live", tone: "badge-success" };
}

export default function DeliveryBannersPage() {
  const {
    data: banners,
    error,
    isLoading,
    mutate,
  } = useDeliveryBanners({ includeInactive: "true" });
  const { data: outlets } = useOutlets();

  const [modal, setModal] = useState(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [togglingId, setTogglingId] = useState(null);

  const openCreate = () => {
    setForm(EMPTY_FORM);
    setModal({ mode: "create" });
  };

  const openEdit = (banner) => {
    setForm({
      ...EMPTY_FORM,
      title: banner.title || "",
      image_url: banner.image_url || "",
      link_url: banner.link_url || "",
      position: banner.position || "top",
      sort_order: banner.sort_order ?? 100,
      starts_at: toInputValue(banner.starts_at),
      ends_at: toInputValue(banner.ends_at),
      is_active: Number(banner.is_active) !== 0,
      outlet_id: banner.outlet_id ? String(banner.outlet_id) : "",
    });
    setModal({ mode: "edit", banner });
  };

  const upload = async (file) => {
    if (!file) return;
    const data = new FormData();
    data.append("file", file);
    setUploading(true);
    try {
      const response = await uploadBannerImage(data);
      const fileId = response?.data?.data?.id;
      if (!fileId) throw new Error("The upload did not return a file id");
      setForm((current) => ({ ...current, image_url: fileUrl(fileId) }));
      toast.success("Banner image uploaded");
    } catch (err) {
      console.error(err);
      toast.error(err?.response?.data?.message || "Could not upload the image");
    } finally {
      setUploading(false);
    }
  };

  const save = async () => {
    if (!form.image_url.trim()) {
      toast.error("A banner image is required");
      return;
    }
    setBusy(true);
    const payload = {
      title: form.title.trim() || null,
      image_url: resolveImage(form.image_url.trim()),
      link_url: form.link_url.trim() || null,
      position: form.position,
      sort_order: Number(form.sort_order) || 100,
      starts_at: fromInputValue(form.starts_at),
      ends_at: fromInputValue(form.ends_at),
      is_active: Boolean(form.is_active),
      outlet_id: form.outlet_id ? Number(form.outlet_id) : null,
    };
    try {
      if (modal.mode === "create") {
        await createDeliveryBanner(payload);
        toast.success("Banner created");
      } else {
        await updateDeliveryBanner(modal.banner.id, payload);
        toast.success("Banner updated");
      }
      await mutate();
      setModal(null);
    } catch (err) {
      console.error(err);
      toast.error(err?.response?.data?.message || "Could not save the banner");
    } finally {
      setBusy(false);
    }
  };

  const toggle = async (banner) => {
    setTogglingId(banner.id);
    try {
      await updateDeliveryBanner(banner.id, {
        is_active: !Number(banner.is_active),
      });
      await mutate();
    } catch (err) {
      console.error(err);
      toast.error(err?.response?.data?.message || "Could not change the banner");
    } finally {
      setTogglingId(null);
    }
  };

  const remove = async (banner) => {
    if (!window.confirm("Delete this banner? This cannot be undone.")) return;
    try {
      await deleteDeliveryBanner(banner.id);
      toast.success("Banner deleted");
      await mutate();
    } catch (err) {
      console.error(err);
      toast.error(err?.response?.data?.message || "Could not delete the banner");
    }
  };

  return (
    <Page className="px-8 py-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h3 className="text-3xl font-light text-restro-text">Delivery banners</h3>
          <p className="mt-1 text-sm text-restro-gray">
            Images for the guest menu carousel. Placement, date window, order and the
            active switch.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => mutate()}
            className="flex items-center gap-1 rounded-lg border border-restro-border-green bg-restro-gray px-3 py-2 text-sm text-restro-text hover:bg-restro-button-hover"
          >
            <IconRefresh size={18} stroke={iconStroke} /> Refresh
          </button>
          <button
            type="button"
            onClick={openCreate}
            className="flex items-center gap-1 rounded-lg border border-restro-border-green bg-restro-green px-3 py-2 text-sm text-white hover:bg-restro-green-button-hover"
          >
            <IconPlus size={18} stroke={iconStroke} /> Add banner
          </button>
        </div>
      </div>

      <StateBlock
        isLoading={isLoading}
        error={error}
        isEmpty={!isLoading && !error && banners.length === 0}
        onRetry={mutate}
        loadingText="Loading banners…"
        errorText="Could not load the delivery banners."
        emptyText="No banners yet. Add the first image for the guest menu carousel."
      >
        <div className="mt-8 grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          {banners.map((banner) => {
            const state = bannerState(banner);
            return (
              <div
                key={banner.id}
                className="overflow-hidden rounded-2xl border border-restro-border-green bg-restro-card-bg text-restro-text"
              >
                <div className="relative h-40 w-full bg-restro-gray">
                  {banner.image_url ? (
                    <img
                      src={resolveImage(banner.image_url)}
                      alt={banner.title || "Delivery banner"}
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <div className="flex h-full items-center justify-center text-sm text-restro-gray">
                      No image
                    </div>
                  )}
                  <span className="absolute left-3 top-3 rounded-full border border-restro-border-green bg-restro-card-bg px-2 py-0.5 text-[11px] capitalize">
                    {banner.position}
                  </span>
                  <span className={`badge badge-sm absolute right-3 top-3 ${state.tone}`}>
                    {state.label}
                  </span>
                </div>

                <div className="p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="truncate font-medium">
                        {banner.title || `Banner #${banner.id}`}
                      </p>
                      <p className="mt-1 text-xs text-restro-gray">
                        {formatWindow(banner)}
                      </p>
                      <p className="mt-1 text-xs text-restro-gray">
                        Order {banner.sort_order} ·{" "}
                        {banner.outlet_id ? `Outlet ${banner.outlet_id}` : "All outlets"}
                      </p>
                    </div>
                    <StatusBadge
                      status={Number(banner.is_active) ? "active" : "inactive"}
                      label={Number(banner.is_active) ? "Active" : "Paused"}
                    />
                  </div>

                  {banner.link_url ? (
                    <p className="mt-2 truncate text-xs text-restro-gray" title={banner.link_url}>
                      {banner.link_url}
                    </p>
                  ) : null}

                  <div className="mt-3 flex items-center gap-2">
                    <label className="relative flex cursor-pointer items-center">
                      <input
                        type="checkbox"
                        className="sr-only peer"
                        checked={Boolean(Number(banner.is_active))}
                        disabled={togglingId === banner.id}
                        onChange={() => toggle(banner)}
                      />
                      <div className="h-6 w-11 rounded-full bg-restro-checkbox after:absolute after:left-[2px] after:top-[2px] after:h-5 after:w-5 after:rounded-full after:border after:bg-white after:transition-all after:content-[''] peer-checked:bg-restro-green peer-checked:after:translate-x-full" />
                    </label>
                    <button
                      type="button"
                      onClick={() => openEdit(banner)}
                      title="Edit banner"
                      className="flex h-8 w-8 items-center justify-center rounded-full hover:bg-restro-button-hover"
                    >
                      <IconPencil size={18} stroke={iconStroke} />
                    </button>
                    <button
                      type="button"
                      onClick={() => remove(banner)}
                      title="Delete banner"
                      className="flex h-8 w-8 items-center justify-center rounded-full text-restro-red hover:bg-restro-button-hover"
                    >
                      <IconTrash size={18} stroke={iconStroke} />
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </StateBlock>

      <Modal
        open={Boolean(modal)}
        title={modal?.mode === "create" ? "Add banner" : "Edit banner"}
        onClose={() => setModal(null)}
        footer={
          <>
            <button
              type="button"
              onClick={() => setModal(null)}
              className="rounded-xl border border-restro-border-green bg-restro-card-bg px-4 py-3 text-restro-text hover:bg-restro-button-hover"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={save}
              disabled={busy || uploading}
              className="ml-3 rounded-xl border border-restro-border-green bg-restro-green px-4 py-3 text-white hover:bg-restro-green-button-hover disabled:opacity-40"
            >
              {busy ? "Saving…" : "Save banner"}
            </button>
          </>
        }
      >
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <label className="mb-1 block text-sm text-gray-500" htmlFor="banner-image">
              Banner image
            </label>
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
              <div className="h-24 w-40 overflow-hidden rounded-lg border border-restro-border-green bg-restro-gray">
                {form.image_url ? (
                  <img
                    src={resolveImage(form.image_url)}
                    alt="Banner preview"
                    className="h-full w-full object-cover"
                  />
                ) : null}
              </div>
              <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-restro-border-green bg-restro-gray px-3 py-2 text-sm text-restro-text hover:bg-restro-button-hover">
                <IconUpload size={16} stroke={iconStroke} />
                {uploading ? "Uploading…" : "Upload image"}
                <input
                  id="banner-image"
                  type="file"
                  accept="image/*"
                  className="hidden"
                  disabled={uploading}
                  onChange={(event) => upload(event.target.files?.[0])}
                />
              </label>
            </div>
            <input
              type="url"
              value={form.image_url}
              onChange={(event) => setForm({ ...form, image_url: event.target.value })}
              placeholder="…or paste an image URL"
              className="mt-2 w-full rounded-lg border border-restro-border-green bg-transparent px-4 py-2 text-sm"
            />
          </div>

          <div>
            <label className="mb-1 block text-sm text-gray-500" htmlFor="banner-title">
              Title
            </label>
            <input
              id="banner-title"
              type="text"
              value={form.title}
              onChange={(event) => setForm({ ...form, title: event.target.value })}
              className="w-full rounded-lg border border-restro-border-green bg-transparent px-4 py-2 text-sm"
            />
          </div>
          <div>
            <label className="mb-1 block text-sm text-gray-500" htmlFor="banner-link">
              Link URL
            </label>
            <input
              id="banner-link"
              type="url"
              value={form.link_url}
              onChange={(event) => setForm({ ...form, link_url: event.target.value })}
              placeholder="https://…"
              className="w-full rounded-lg border border-restro-border-green bg-transparent px-4 py-2 text-sm"
            />
          </div>
          <div>
            <label className="mb-1 block text-sm text-gray-500" htmlFor="banner-position">
              Position
            </label>
            <select
              id="banner-position"
              value={form.position}
              onChange={(event) => setForm({ ...form, position: event.target.value })}
              className="select select-bordered w-full bg-transparent"
            >
              {POSITIONS.map((position) => (
                <option key={position} value={position}>
                  {position}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="mb-1 block text-sm text-gray-500" htmlFor="banner-sort">
              Sort order
            </label>
            <input
              id="banner-sort"
              type="number"
              value={form.sort_order}
              onChange={(event) => setForm({ ...form, sort_order: event.target.value })}
              className="w-full rounded-lg border border-restro-border-green bg-transparent px-4 py-2 text-sm"
            />
          </div>
          <div>
            <label className="mb-1 block text-sm text-gray-500" htmlFor="banner-start">
              Starts at
            </label>
            <input
              id="banner-start"
              type="datetime-local"
              value={form.starts_at}
              onChange={(event) => setForm({ ...form, starts_at: event.target.value })}
              className="w-full rounded-lg border border-restro-border-green bg-transparent px-4 py-2 text-sm"
            />
          </div>
          <div>
            <label className="mb-1 block text-sm text-gray-500" htmlFor="banner-end">
              Ends at
            </label>
            <input
              id="banner-end"
              type="datetime-local"
              value={form.ends_at}
              onChange={(event) => setForm({ ...form, ends_at: event.target.value })}
              className="w-full rounded-lg border border-restro-border-green bg-transparent px-4 py-2 text-sm"
            />
          </div>
          <div>
            <label className="mb-1 block text-sm text-gray-500" htmlFor="banner-outlet">
              Outlet
            </label>
            <select
              id="banner-outlet"
              value={form.outlet_id}
              onChange={(event) => setForm({ ...form, outlet_id: event.target.value })}
              className="select select-bordered w-full bg-transparent"
            >
              <option value="">All outlets</option>
              {outlets.map((outlet) => (
                <option key={outlet.id} value={outlet.id}>
                  {outlet.name}
                </option>
              ))}
            </select>
          </div>
          <label className="flex items-center gap-2 text-sm text-restro-text">
            <input
              type="checkbox"
              className="checkbox checkbox-sm"
              checked={form.is_active}
              onChange={(event) =>
                setForm({ ...form, is_active: event.target.checked })
              }
            />
            Active
          </label>
        </div>
        <p className="mt-3 text-xs text-restro-gray">
          A banner only reaches guests when it is active and the current time is inside
          the start/end window.
        </p>
      </Modal>
    </Page>
  );
}
