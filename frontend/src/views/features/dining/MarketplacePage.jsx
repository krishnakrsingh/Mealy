/**
 * Marketplace — outbound aggregator integrations (Zomato, Swiggy, Uber Eats,
 * Glovo, Deliveroo): credentials, connection tests, catalogue pushes, item
 * mappings and the per-provider outbound event log.
 *
 * A provider without credentials is shown as "Not configured" and no call is
 * pretended to succeed.
 */

import React, { useMemo, useState } from "react";
import Page from "../../../components/Page";
import {
  IconBolt,
  IconKey,
  IconPencil,
  IconPlug,
  IconPlus,
  IconRefresh,
  IconSend,
} from "@tabler/icons-react";
import { iconStroke } from "../../../config/config";
import toast from "react-hot-toast";
import {
  pushMarketplaceCatalogue,
  saveAggregatorIntegration,
  saveMarketplaceCredentials,
  saveMarketplaceItemMappings,
  testMarketplaceConnection,
  useMarketplaceEvents,
  useMarketplaceIntegrations,
  useMarketplaceItemMappings,
  useMenuCatalog,
} from "./api";
import { Modal, StateBlock } from "./ui";

const PROVIDERS = [
  { id: "zomato", name: "Zomato" },
  { id: "swiggy", name: "Swiggy" },
  { id: "uber_eats", name: "Uber Eats" },
  { id: "glovo", name: "Glovo" },
  { id: "deliveroo", name: "Deliveroo" },
];

function parseSettings(raw) {
  if (!raw) return {};
  if (typeof raw === "string") {
    try {
      return JSON.parse(raw) || {};
    } catch (error) {
      return {};
    }
  }
  return raw;
}

function outboundOf(integration) {
  return parseSettings(integration?.settings).outbound || null;
}

function isConfigured(integration) {
  const outbound = outboundOf(integration);
  return Boolean(outbound?.base_url && outbound?.api_key);
}

function statusOf(integration) {
  if (!integration) return { label: "Not configured", tone: "badge-ghost", value: "missing" };
  if (!Number(integration.is_enabled ?? 1)) {
    return { label: "Disabled", tone: "badge-ghost", value: "disabled" };
  }
  if (!isConfigured(integration)) {
    return { label: "Credentials missing", tone: "badge-warning", value: "not_configured" };
  }
  return { label: "Configured", tone: "badge-success", value: "configured" };
}

function maskKey(value) {
  if (!value) return "—";
  const text = String(value);
  if (text.length <= 6) return "••••••";
  return `${text.slice(0, 4)}••••${text.slice(-2)}`;
}

function formatDate(value) {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return date.toLocaleString();
}

function outcomeTone(outcome) {
  if (!outcome) return "badge-ghost";
  if (outcome.ok) return "badge-success";
  if (outcome.status === "not_configured" || outcome.code === "NOT_CONFIGURED") {
    return "badge-warning";
  }
  return "badge-error";
}

function outcomeText(outcome) {
  if (!outcome) return "";
  if (outcome.ok) {
    return outcome.http_status ? `Connected (HTTP ${outcome.http_status})` : "Connected";
  }
  return outcome.message || outcome.code || "The provider did not accept the call";
}

function eventTone(status) {
  const value = String(status || "").toLowerCase();
  if (["ok", "success", "sent"].includes(value)) return "badge-success";
  if (["not_configured", "queued", "pending", "retrying"].includes(value)) {
    return "badge-warning";
  }
  if (["failed", "error"].includes(value)) return "badge-error";
  return "badge-ghost";
}

export default function MarketplacePage() {
  const {
    data: integrations,
    error,
    isLoading,
    mutate: mutateIntegrations,
  } = useMarketplaceIntegrations();
  const { data: catalogue } = useMenuCatalog();

  const [selectedProvider, setSelectedProvider] = useState("zomato");
  const [lastTest, setLastTest] = useState({});
  const [busy, setBusy] = useState("");
  const [pushItemId, setPushItemId] = useState("");
  const [credentialsOpen, setCredentialsOpen] = useState(false);
  const [credentialsForm, setCredentialsForm] = useState({
    base_url: "",
    api_key: "",
    api_secret: "",
    timeout_ms: 8000,
  });
  const [mappingOpen, setMappingOpen] = useState(false);
  const [mappingForm, setMappingForm] = useState({
    menu_item_id: "",
    provider_item_id: "",
    price: "",
    is_available: true,
  });

  const provider = useMemo(
    () => PROVIDERS.find((entry) => entry.id === selectedProvider) || PROVIDERS[0],
    [selectedProvider]
  );

  const providerIntegrations = useMemo(
    () => integrations.filter((entry) => entry.provider === selectedProvider),
    [integrations, selectedProvider]
  );

  const integration = providerIntegrations[0] || null;
  const integrationStatus = statusOf(integration);

  const {
    data: mappings,
    mutate: mutateMappings,
  } = useMarketplaceItemMappings(integration?.id);

  const {
    data: events,
    isLoading: eventsLoading,
    error: eventsError,
    mutate: mutateEvents,
  } = useMarketplaceEvents(
    integration
      ? { integration_id: integration.id, limit: 50 }
      : { provider: selectedProvider, limit: 50 }
  );

  const refreshAll = async () => {
    await mutateIntegrations();
    await mutateMappings();
    await mutateEvents();
  };

  const testConnection = async () => {
    if (!integration) {
      toast.error("Save the provider integration before testing it");
      return;
    }
    setBusy("test");
    try {
      const response = await testMarketplaceConnection(integration.id);
      const outcome = response?.data?.result || null;
      setLastTest((current) => ({ ...current, [selectedProvider]: outcome }));
      if (outcome?.ok) {
        toast.success(`${provider.name} connection OK`);
      } else {
        toast.error(outcomeText(outcome) || `${provider.name} connection failed`);
      }
      await mutateEvents();
    } catch (err) {
      console.error(err);
      toast.error(err?.response?.data?.message || "Could not test the connection");
    } finally {
      setBusy("");
    }
  };

  const pushAll = async () => {
    if (!integration) {
      toast.error("Save the provider integration before pushing the catalogue");
      return;
    }
    setBusy("push-all");
    try {
      const response = await pushMarketplaceCatalogue(integration.id);
      const outcome = response?.data?.result || null;
      toast[outcome?.ok ? "success" : "error"](
        outcomeText(outcome) || "Catalogue push finished"
      );
      await mutateMappings();
      await mutateEvents();
    } catch (err) {
      console.error(err);
      toast.error(err?.response?.data?.message || "Could not push the catalogue");
    } finally {
      setBusy("");
    }
  };

  const pushOne = async () => {
    if (!integration || !pushItemId) return;
    setBusy("push-one");
    try {
      const response = await pushMarketplaceCatalogue(integration.id, [
        Number(pushItemId),
      ]);
      const outcome = response?.data?.result || null;
      toast[outcome?.ok ? "success" : "error"](
        outcomeText(outcome) || "Catalogue push finished"
      );
      await mutateMappings();
      await mutateEvents();
    } catch (err) {
      console.error(err);
      toast.error(err?.response?.data?.message || "Could not push the item");
    } finally {
      setBusy("");
    }
  };

  const addIntegration = async () => {
    setBusy("add");
    try {
      await saveAggregatorIntegration({
        provider: provider.id,
        display_name: provider.name,
        is_enabled: true,
      });
      toast.success(`${provider.name} integration created`);
      await mutateIntegrations();
    } catch (err) {
      console.error(err);
      toast.error(err?.response?.data?.message || "Could not create the integration");
    } finally {
      setBusy("");
    }
  };

  const openCredentials = () => {
    if (!integration) return;
    const outbound = outboundOf(integration) || {};
    setCredentialsForm({
      base_url: outbound.base_url || "",
      api_key: outbound.api_key || "",
      api_secret: "",
      timeout_ms: outbound.timeout_ms || 8000,
    });
    setCredentialsOpen(true);
  };

  const saveCredentials = async () => {
    if (!integration) return;
    if (!credentialsForm.base_url.trim() || !credentialsForm.api_key.trim()) {
      toast.error("A base URL and an API key are required");
      return;
    }
    setBusy("credentials");
    try {
      await saveMarketplaceCredentials(integration.id, {
        base_url: credentialsForm.base_url.trim(),
        api_key: credentialsForm.api_key.trim(),
        api_secret: credentialsForm.api_secret,
        timeout_ms: Number(credentialsForm.timeout_ms) || 8000,
      });
      toast.success("Credentials saved");
      setCredentialsOpen(false);
      await mutateIntegrations();
    } catch (err) {
      console.error(err);
      toast.error(err?.response?.data?.message || "Could not save the credentials");
    } finally {
      setBusy("");
    }
  };

  const openMapping = (row = null) => {
    setMappingForm({
      menu_item_id: row?.menu_item_id ? String(row.menu_item_id) : "",
      provider_item_id: row?.provider_item_id || "",
      price: row?.price ?? "",
      is_available: row ? Number(row.is_available) !== 0 : true,
    });
    setMappingOpen(true);
  };

  const saveMapping = async () => {
    if (!integration) return;
    if (!mappingForm.menu_item_id) {
      toast.error("Choose one of your menu items");
      return;
    }
    setBusy("mapping");
    try {
      await saveMarketplaceItemMappings(integration.id, [
        {
          menu_item_id: Number(mappingForm.menu_item_id),
          provider_item_id: mappingForm.provider_item_id.trim() || null,
          price:
            mappingForm.price === "" || mappingForm.price === null
              ? null
              : Number(mappingForm.price),
          is_available: Boolean(mappingForm.is_available),
        },
      ]);
      toast.success("Item mapping saved");
      setMappingOpen(false);
      await mutateMappings();
    } catch (err) {
      console.error(err);
      toast.error(err?.response?.data?.message || "Could not save the mapping");
    } finally {
      setBusy("");
    }
  };

  const lastOutcome = lastTest[selectedProvider];

  return (
    <Page className="px-8 py-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h3 className="text-3xl font-light text-restro-text">Marketplace</h3>
          <p className="mt-1 text-sm text-restro-gray">
            Outbound delivery partners. Credentials, connection checks, catalogue
            pushes and the outbound event log.
          </p>
        </div>
        <button
          type="button"
          onClick={() => refreshAll()}
          className="flex items-center gap-1 rounded-lg border border-restro-border-green bg-restro-gray px-3 py-2 text-sm text-restro-text hover:bg-restro-button-hover"
        >
          <IconRefresh size={18} stroke={iconStroke} /> Refresh
        </button>
      </div>

      <StateBlock
        isLoading={isLoading}
        error={error}
        isEmpty={false}
        onRetry={() => mutateIntegrations()}
        loadingText="Loading marketplace integrations…"
        errorText="Could not load the marketplace integrations."
      >
        <div className="mt-6 grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-5">
          {PROVIDERS.map((entry) => {
            const row = integrations.find((item) => item.provider === entry.id) || null;
            const status = statusOf(row);
            const active = selectedProvider === entry.id;
            return (
              <div
                key={entry.id}
                role="button"
                tabIndex={0}
                onClick={() => setSelectedProvider(entry.id)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" || event.key === " ") {
                    setSelectedProvider(entry.id);
                  }
                }}
                className={`rounded-2xl border px-4 py-4 text-left text-restro-text transition ${
                  active
                    ? "border-restro-green bg-restro-card-bg shadow-sm"
                    : "border-restro-border-green bg-restro-card-bg hover:bg-restro-button-hover"
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="font-medium">{row?.display_name || entry.name}</p>
                    <p className="text-xs text-restro-gray">{entry.id}</p>
                  </div>
                  <IconPlug size={18} stroke={iconStroke} className="text-restro-gray" />
                </div>
                <div className="mt-3 flex flex-wrap items-center gap-1">
                  <span className={`badge badge-sm ${status.tone}`}>{status.label}</span>
                  {row ? (
                    <span className="badge badge-ghost badge-sm">
                      #{row.id}
                      {row.outlet_id ? ` · outlet ${row.outlet_id}` : ""}
                    </span>
                  ) : null}
                </div>
                {row ? (
                  <p className="mt-3 text-[11px] text-restro-gray">
                    Open this card to test, map and push.
                  </p>
                ) : null}
              </div>
            );
          })}
        </div>

        <div className="mt-8 grid grid-cols-1 gap-6 xl:grid-cols-3">
          <section className="rounded-2xl border border-restro-border-green bg-restro-card-bg p-5 text-restro-text xl:col-span-2">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h4 className="text-xl font-medium">{provider.name}</h4>
                <p className="text-sm text-restro-gray">
                  {integration
                    ? `Integration #${integration.id}${
                        integration.outlet_id ? ` · outlet ${integration.outlet_id}` : " · all outlets"
                      }`
                    : "No integration saved for this provider yet."}
                </p>
              </div>
              <span className={`badge ${integrationStatus.tone}`}>
                {integrationStatus.label}
              </span>
            </div>

            {integration ? (
              <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="rounded-xl border border-restro-border-green px-3 py-2">
                  <p className="text-xs text-restro-gray">Base URL</p>
                  <p className="truncate text-sm">
                    {outboundOf(integration)?.base_url || "—"}
                  </p>
                </div>
                <div className="rounded-xl border border-restro-border-green px-3 py-2">
                  <p className="text-xs text-restro-gray">API key</p>
                  <p className="text-sm">{maskKey(outboundOf(integration)?.api_key)}</p>
                </div>
                <div className="rounded-xl border border-restro-border-green px-3 py-2">
                  <p className="text-xs text-restro-gray">Secret</p>
                  <p className="text-sm">
                    {outboundOf(integration)?.api_secret_encrypted ? "Stored (encrypted)" : "—"}
                  </p>
                </div>
                <div className="rounded-xl border border-restro-border-green px-3 py-2">
                  <p className="text-xs text-restro-gray">Timeout</p>
                  <p className="text-sm">
                    {outboundOf(integration)?.timeout_ms
                      ? `${outboundOf(integration).timeout_ms} ms`
                      : "8000 ms"}
                  </p>
                </div>
              </div>
            ) : (
              <p className="mt-4 text-sm text-restro-gray">
                Create the integration record first. Outbound calls return an honest
                NOT_CONFIGURED answer until credentials are saved.
              </p>
            )}

            {lastOutcome ? (
              <div className="mt-4 rounded-xl border border-restro-border-green px-3 py-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className={`badge badge-sm ${outcomeTone(lastOutcome)}`}>
                    {lastOutcome.ok ? "OK" : lastOutcome.status || lastOutcome.code || "Failed"}
                  </span>
                  <p className="text-sm">{outcomeText(lastOutcome)}</p>
                </div>
              </div>
            ) : null}

            <div className="mt-4 flex flex-wrap items-center gap-2">
              {integration ? (
                <>
                  <button
                    type="button"
                    onClick={testConnection}
                    disabled={busy === "test"}
                    className="flex items-center gap-1 rounded-lg border border-restro-border-green bg-restro-green px-3 py-2 text-sm text-white hover:bg-restro-green-button-hover disabled:opacity-40"
                  >
                    <IconBolt size={16} stroke={iconStroke} />
                    {busy === "test" ? "Testing…" : "Test connection"}
                  </button>
                  <button
                    type="button"
                    onClick={openCredentials}
                    className="flex items-center gap-1 rounded-lg border border-restro-border-green bg-restro-gray px-3 py-2 text-sm hover:bg-restro-button-hover"
                  >
                    <IconKey size={16} stroke={iconStroke} /> Credentials
                  </button>
                  <button
                    type="button"
                    onClick={pushAll}
                    disabled={busy === "push-all"}
                    className="flex items-center gap-1 rounded-lg border border-restro-border-green bg-restro-gray px-3 py-2 text-sm hover:bg-restro-button-hover disabled:opacity-40"
                  >
                    <IconSend size={16} stroke={iconStroke} />
                    {busy === "push-all" ? "Pushing…" : "Push full catalogue"}
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={addIntegration}
                  disabled={busy === "add"}
                  className="flex items-center gap-1 rounded-lg border border-restro-border-green bg-restro-green px-3 py-2 text-sm text-white hover:bg-restro-green-button-hover disabled:opacity-40"
                >
                  <IconPlus size={16} stroke={iconStroke} />
                  {busy === "add" ? "Creating…" : "Add integration"}
                </button>
              )}
            </div>
          </section>

          <section className="rounded-2xl border border-restro-border-green bg-restro-card-bg p-5 text-restro-text">
            <h4 className="text-lg font-medium">Push one item</h4>
            <p className="mt-1 text-xs text-restro-gray">
              Send a single menu item to {provider.name}. Mapped provider IDs are reused;
              unmapped items get a generated one.
            </p>
            <select
              className="select select-bordered mt-3 w-full bg-transparent"
              value={pushItemId}
              onChange={(event) => setPushItemId(event.target.value)}
              disabled={!integration}
            >
              <option value="">Choose a menu item</option>
              {catalogue.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.title}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={pushOne}
              disabled={!integration || !pushItemId || busy === "push-one"}
              className="mt-3 flex w-full items-center justify-center gap-1 rounded-lg border border-restro-border-green bg-restro-gray px-3 py-2 text-sm hover:bg-restro-button-hover disabled:opacity-40"
            >
              <IconSend size={16} stroke={iconStroke} />
              {busy === "push-one" ? "Pushing…" : "Push selected item"}
            </button>
          </section>
        </div>

        <section className="mt-6 rounded-2xl border border-restro-border-green bg-restro-card-bg p-5 text-restro-text">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h4 className="text-lg font-medium">Item mapping</h4>
              <p className="text-xs text-restro-gray">
                Your dish ↔ {provider.name} item ID, with the pushed price and availability.
              </p>
            </div>
            <button
              type="button"
              onClick={() => openMapping()}
              disabled={!integration}
              className="flex items-center gap-1 rounded-lg border border-restro-border-green bg-restro-gray px-3 py-2 text-sm hover:bg-restro-button-hover disabled:opacity-40"
            >
              <IconPlus size={16} stroke={iconStroke} /> Map item
            </button>
          </div>

          <div className="mt-4 overflow-x-auto">
            <table className="table table-sm">
              <thead>
                <tr className="text-restro-gray">
                  <th>Our item</th>
                  <th>Provider item ID</th>
                  <th>Price</th>
                  <th>Available</th>
                  <th>Last pushed</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {mappings.length ? (
                  mappings.map((row) => (
                    <tr key={row.id || `${row.menu_item_id}-${row.provider_item_id}`}>
                      <td>
                        <p className="text-sm">{row.local_title || `Item #${row.menu_item_id}`}</p>
                        <p className="text-[11px] text-restro-gray">
                          #{row.menu_item_id}
                        </p>
                      </td>
                      <td className="font-mono text-xs">{row.provider_item_id || "—"}</td>
                      <td>{row.price ?? row.local_price ?? "—"}</td>
                      <td>
                        <span
                          className={`badge badge-sm ${
                            Number(row.is_available) === 0 ? "badge-ghost" : "badge-success"
                          }`}
                        >
                          {Number(row.is_available) === 0 ? "No" : "Yes"}
                        </span>
                      </td>
                      <td className="text-xs">{formatDate(row.last_pushed_at)}</td>
                      <td>
                        <button
                          type="button"
                          onClick={() => openMapping(row)}
                          title="Edit mapping"
                          className="flex h-8 w-8 items-center justify-center rounded-full hover:bg-restro-button-hover"
                        >
                          <IconPencil size={16} stroke={iconStroke} />
                        </button>
                      </td>
                    </tr>
                  ))
                ) : (
                  <tr>
                    <td colSpan={6} className="py-6 text-center text-sm text-restro-gray">
                      {integration
                        ? "No items are mapped to this provider yet."
                        : "Create the integration to start mapping items."}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>

        <section className="mt-6 rounded-2xl border border-restro-border-green bg-restro-card-bg p-5 text-restro-text">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h4 className="text-lg font-medium">Outbound event log</h4>
              <p className="text-xs text-restro-gray">
                The last 50 calls for {provider.name}, newest first.
              </p>
            </div>
            <button
              type="button"
              onClick={() => mutateEvents()}
              className="flex items-center gap-1 rounded-lg border border-restro-border-green bg-restro-gray px-3 py-2 text-sm hover:bg-restro-button-hover"
            >
              <IconRefresh size={16} stroke={iconStroke} /> Refresh log
            </button>
          </div>

          {eventsError ? (
            <p className="mt-4 text-sm text-restro-red">
              {eventsError?.message || "Could not load the event log."}
            </p>
          ) : eventsLoading ? (
            <p className="mt-4 text-sm text-restro-gray">Loading events…</p>
          ) : (
            <div className="mt-4 overflow-x-auto">
              <table className="table table-sm">
                <thead>
                  <tr className="text-restro-gray">
                    <th>Time</th>
                    <th>Event</th>
                    <th>Status</th>
                    <th>HTTP</th>
                    <th>Detail</th>
                    <th>Order</th>
                  </tr>
                </thead>
                <tbody>
                  {events.length ? (
                    events.map((event) => (
                      <tr key={event.id}>
                        <td className="whitespace-nowrap text-xs">
                          {formatDate(event.created_at)}
                        </td>
                        <td className="text-xs">{event.event_type || "—"}</td>
                        <td>
                          <span className={`badge badge-sm ${eventTone(event.status)}`}>
                            {event.status || "—"}
                          </span>
                        </td>
                        <td className="text-xs">{event.http_status ?? "—"}</td>
                        <td className="max-w-[360px] truncate text-xs" title={event.error_message || event.response_summary || ""}>
                          {event.error_message || event.response_summary || "—"}
                        </td>
                        <td className="text-xs">
                          {event.external_order_id || event.delivery_order_id || "—"}
                        </td>
                      </tr>
                    ))
                  ) : (
                    <tr>
                      <td colSpan={6} className="py-6 text-center text-sm text-restro-gray">
                        No outbound calls recorded for this provider yet.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </StateBlock>

      <Modal
        open={credentialsOpen}
        title={`${provider.name} credentials`}
        onClose={() => setCredentialsOpen(false)}
        footer={
          <>
            <button
              type="button"
              onClick={() => setCredentialsOpen(false)}
              className="rounded-xl border border-restro-border-green bg-restro-card-bg px-4 py-3 text-restro-text hover:bg-restro-button-hover"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={saveCredentials}
              disabled={busy === "credentials"}
              className="ml-3 rounded-xl border border-restro-border-green bg-restro-green px-4 py-3 text-white hover:bg-restro-green-button-hover disabled:opacity-40"
            >
              {busy === "credentials" ? "Saving…" : "Save"}
            </button>
          </>
        }
      >
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <label className="mb-1 block text-sm text-gray-500" htmlFor="mp-base-url">
              Base URL
            </label>
            <input
              id="mp-base-url"
              type="url"
              value={credentialsForm.base_url}
              onChange={(event) =>
                setCredentialsForm({ ...credentialsForm, base_url: event.target.value })
              }
              placeholder="https://partner-api.example.com"
              className="w-full rounded-lg border border-restro-border-green bg-transparent px-4 py-2 text-sm"
            />
          </div>
          <div>
            <label className="mb-1 block text-sm text-gray-500" htmlFor="mp-api-key">
              API key
            </label>
            <input
              id="mp-api-key"
              type="text"
              value={credentialsForm.api_key}
              onChange={(event) =>
                setCredentialsForm({ ...credentialsForm, api_key: event.target.value })
              }
              className="w-full rounded-lg border border-restro-border-green bg-transparent px-4 py-2 text-sm"
            />
          </div>
          <div>
            <label className="mb-1 block text-sm text-gray-500" htmlFor="mp-api-secret">
              API secret
            </label>
            <input
              id="mp-api-secret"
              type="password"
              value={credentialsForm.api_secret}
              onChange={(event) =>
                setCredentialsForm({ ...credentialsForm, api_secret: event.target.value })
              }
              placeholder="Leave blank to keep the saved secret"
              className="w-full rounded-lg border border-restro-border-green bg-transparent px-4 py-2 text-sm"
            />
          </div>
          <div>
            <label className="mb-1 block text-sm text-gray-500" htmlFor="mp-timeout">
              Timeout (ms)
            </label>
            <input
              id="mp-timeout"
              type="number"
              min="1000"
              step="500"
              value={credentialsForm.timeout_ms}
              onChange={(event) =>
                setCredentialsForm({ ...credentialsForm, timeout_ms: event.target.value })
              }
              className="w-full rounded-lg border border-restro-border-green bg-transparent px-4 py-2 text-sm"
            />
          </div>
        </div>
        <p className="mt-3 text-xs text-restro-gray">
          The secret is encrypted by the backend and never returned to this screen.
        </p>
      </Modal>

      <Modal
        open={mappingOpen}
        title={`Map an item to ${provider.name}`}
        onClose={() => setMappingOpen(false)}
        footer={
          <>
            <button
              type="button"
              onClick={() => setMappingOpen(false)}
              className="rounded-xl border border-restro-border-green bg-restro-card-bg px-4 py-3 text-restro-text hover:bg-restro-button-hover"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={saveMapping}
              disabled={busy === "mapping"}
              className="ml-3 rounded-xl border border-restro-border-green bg-restro-green px-4 py-3 text-white hover:bg-restro-green-button-hover disabled:opacity-40"
            >
              {busy === "mapping" ? "Saving…" : "Save mapping"}
            </button>
          </>
        }
      >
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <label className="mb-1 block text-sm text-gray-500" htmlFor="mp-menu-item">
              Our menu item
            </label>
            <select
              id="mp-menu-item"
              value={mappingForm.menu_item_id}
              onChange={(event) =>
                setMappingForm({ ...mappingForm, menu_item_id: event.target.value })
              }
              className="select select-bordered w-full bg-transparent"
            >
              <option value="">Choose a menu item</option>
              {catalogue.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.title}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="mb-1 block text-sm text-gray-500" htmlFor="mp-provider-item">
              Provider item ID
            </label>
            <input
              id="mp-provider-item"
              type="text"
              value={mappingForm.provider_item_id}
              onChange={(event) =>
                setMappingForm({
                  ...mappingForm,
                  provider_item_id: event.target.value,
                })
              }
              placeholder="e.g. mp_12_345"
              className="w-full rounded-lg border border-restro-border-green bg-transparent px-4 py-2 text-sm"
            />
          </div>
          <div>
            <label className="mb-1 block text-sm text-gray-500" htmlFor="mp-price">
              Provider price
            </label>
            <input
              id="mp-price"
              type="number"
              min="0"
              step="0.01"
              value={mappingForm.price}
              onChange={(event) =>
                setMappingForm({ ...mappingForm, price: event.target.value })
              }
              className="w-full rounded-lg border border-restro-border-green bg-transparent px-4 py-2 text-sm"
            />
          </div>
          <label className="flex items-center gap-2 text-sm text-restro-text sm:col-span-2">
            <input
              type="checkbox"
              className="checkbox checkbox-sm"
              checked={mappingForm.is_available}
              onChange={(event) =>
                setMappingForm({
                  ...mappingForm,
                  is_available: event.target.checked,
                })
              }
            />
            Available on {provider.name}
          </label>
        </div>
      </Modal>
    </Page>
  );
}
