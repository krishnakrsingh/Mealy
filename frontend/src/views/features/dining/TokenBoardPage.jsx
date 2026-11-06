/**
 * Token board — the staff view of the public "now serving" screen.
 *
 * The public board is addressed by the outlet's display token. The staff screen
 * reads that token from the counter QR sheet, a pasted link, or the token it
 * generated itself. Only token numbers, states and wait times are shown.
 */

import React, { useEffect, useMemo, useRef, useState } from "react";
import Page from "../../../components/Page";
import {
  IconCheck,
  IconClock,
  IconCopy,
  IconExternalLink,
  IconKey,
  IconRefresh,
} from "@tabler/icons-react";
import { iconStroke } from "../../../config/config";
import toast from "react-hot-toast";
import { useOutlets } from "../core/api";
import {
  rotateDisplayToken,
  useQrSheet,
  useTokenBoard,
} from "./api";
import { StateBlock } from "./ui";

const TOKEN_STORAGE_PREFIX = "restropro.tokenBoard.";

function storageKey(outletId) {
  return `${TOKEN_STORAGE_PREFIX}${outletId}`;
}

function readQueryToken() {
  if (typeof window === "undefined") return "";
  return new URLSearchParams(window.location.search).get("token") || "";
}

function readQueryOutlet() {
  if (typeof window === "undefined") return "";
  return new URLSearchParams(window.location.search).get("outlet") || "";
}

function elapsedLabel(value) {
  const minutes = Math.max(0, Math.round(Number(value) || 0));
  if (minutes < 1) return "just now";
  if (minutes === 1) return "1 min";
  return `${minutes} min`;
}

function boardTokenFromSheet(sheet) {
  const cards = sheet?.cards || [];
  const board = cards.find((card) => /token-board/i.test(card.menu_url || ""));
  if (!board?.menu_url) return "";
  try {
    return new URL(board.menu_url, window.location.origin).searchParams.get("token") || "";
  } catch (error) {
    return "";
  }
}

export default function TokenBoardPage() {
  const { data: outlets, isLoading: outletsLoading, error: outletsError } = useOutlets();
  const [outletId, setOutletId] = useState("");
  const [token, setToken] = useState("");
  const [manualToken, setManualToken] = useState("");
  const [busy, setBusy] = useState(false);
  const queryTokenRef = useRef(readQueryToken());
  const queryTokenAppliedRef = useRef(false);

  const { data: counterSheet, isLoading: counterLoading } = useQrSheet(
    outletId && !token ? outletId : null,
    "counter"
  );

  const { data: board, error, isLoading, mutate } = useTokenBoard(outletId, token);

  useEffect(() => {
    if (!outlets.length) return;
    const fromQuery = readQueryOutlet();
    const known = outlets.some((outlet) => String(outlet.id) === String(fromQuery));
    const next = known ? fromQuery : String(outlets[0].id);
    setOutletId((current) => current || next);
  }, [outlets]);

  useEffect(() => {
    if (!outletId) return;
    const stored = window.localStorage.getItem(storageKey(outletId)) || "";
    if (!queryTokenAppliedRef.current && queryTokenRef.current) {
      queryTokenAppliedRef.current = true;
      if (!stored) {
        window.localStorage.setItem(storageKey(outletId), queryTokenRef.current);
      }
      setToken(queryTokenRef.current);
    } else {
      setToken(stored);
    }
    setManualToken("");
  }, [outletId]);

  useEffect(() => {
    if (token || !counterSheet) return;
    const discovered = boardTokenFromSheet(counterSheet);
    if (!discovered) return;
    window.localStorage.setItem(storageKey(outletId), discovered);
    setToken(discovered);
  }, [counterSheet, outletId, token]);

  const displayUrl = useMemo(() => {
    if (!outletId || typeof window === "undefined") return "";
    return `${window.location.origin}/display/${outletId}/now-serving`;
  }, [outletId]);

  const useToken = (value) => {
    if (!outletId || !value) return;
    window.localStorage.setItem(storageKey(outletId), value);
    setToken(value);
    setManualToken("");
  };

  const generateToken = async () => {
    if (!outletId) return;
    if (
      token &&
      !window.confirm(
        "Create a new board token? The current wall-screen link for this outlet will stop working."
      )
    ) {
      return;
    }
    setBusy(true);
    try {
      const response = await rotateDisplayToken(outletId);
      const next = response?.data?.display_token;
      if (!next) throw new Error("The server did not return a token");
      useToken(next);
      toast.success("New board token created");
    } catch (err) {
      console.error(err);
      toast.error(err?.response?.data?.message || "Could not create a board token");
    } finally {
      setBusy(false);
    }
  };

  const copyDisplayLink = async () => {
    if (!displayUrl) return;
    try {
      await navigator.clipboard.writeText(displayUrl);
      toast.success("Display link copied");
    } catch (error) {
      toast.error("Could not copy the link");
    }
  };

  const openDisplay = () => {
    if (displayUrl) window.open(displayUrl, "_blank", "noopener,noreferrer");
  };

  const outletSelector = (
    <select
      className="select select-bordered bg-transparent text-restro-text"
      value={outletId}
      onChange={(event) => setOutletId(event.target.value)}
      aria-label="Outlet"
    >
      {outlets.map((outlet) => (
        <option key={outlet.id} value={outlet.id}>
          {outlet.name}
        </option>
      ))}
    </select>
  );

  const noTokenPanel = (
    <div className="mt-8 max-w-2xl rounded-2xl border border-restro-border-green bg-restro-card-bg p-6 text-restro-text">
      <div className="flex items-center gap-2">
        <IconKey size={22} stroke={iconStroke} />
        <h4 className="text-lg font-medium">This board needs an access token</h4>
      </div>
      <p className="mt-2 text-sm text-restro-gray">
        The public board is protected by the outlet's display token. Paste the token from
        the wall-screen link, or create a new one. Creating a new token replaces the
        current public link.
      </p>
      <div className="mt-4 flex flex-col gap-2 sm:flex-row">
        <input
          type="text"
          value={manualToken}
          onChange={(event) => setManualToken(event.target.value)}
          placeholder="Paste the board token"
          className="w-full rounded-lg border border-restro-border-green bg-transparent px-4 py-2 text-sm"
        />
        <button
          type="button"
          onClick={() => useToken(manualToken.trim())}
          disabled={!manualToken.trim()}
          className="rounded-lg border border-restro-border-green bg-restro-gray px-3 py-2 text-sm text-restro-text hover:bg-restro-button-hover disabled:opacity-40"
        >
          Use token
        </button>
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={generateToken}
          disabled={busy}
          className="rounded-lg border border-restro-border-green bg-restro-green px-3 py-2 text-sm text-white hover:bg-restro-green-button-hover disabled:opacity-40"
        >
          {busy ? "Creating…" : "Create board token"}
        </button>
        <button
          type="button"
          onClick={copyDisplayLink}
          className="flex items-center gap-1 rounded-lg border border-restro-border-green bg-restro-gray px-3 py-2 text-sm text-restro-text hover:bg-restro-button-hover"
        >
          <IconCopy size={16} stroke={iconStroke} /> Copy display link
        </button>
      </div>
    </div>
  );

  const hasBoardContent =
    board &&
    (board.ready?.length || board.preparing_detail?.length || board.now_serving?.length);

  return (
    <Page className="px-8 py-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h3 className="text-3xl font-light text-restro-text">Token board</h3>
          <p className="mt-1 text-sm text-restro-gray">
            Live counter and takeaway tokens — numbers, states and wait times only.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {outlets.length ? outletSelector : null}
          <button
            type="button"
            onClick={() => mutate()}
            className="flex items-center gap-1 rounded-lg border border-restro-border-green bg-restro-gray px-3 py-2 text-sm text-restro-text hover:bg-restro-button-hover"
          >
            <IconRefresh size={18} stroke={iconStroke} /> Refresh
          </button>
        </div>
      </div>

      <StateBlock
        isLoading={outletsLoading}
        error={outletsError}
        isEmpty={!outletsLoading && !outletsError && outlets.length === 0}
        onRetry={() => window.location.reload()}
        loadingText="Loading outlets…"
        errorText="Could not load the outlets."
        emptyText="Add an outlet before opening a token board."
      >
        <div className="mt-4 flex flex-wrap items-center gap-3 text-xs text-restro-gray">
          <span className="flex items-center gap-1">
            <IconClock size={14} stroke={iconStroke} /> Auto-refreshes every 5 seconds
          </span>
          {token ? (
            <button
              type="button"
              onClick={copyDisplayLink}
              className="flex items-center gap-1 hover:text-restro-text"
            >
              <IconCopy size={14} stroke={iconStroke} /> Copy display link
            </button>
          ) : null}
          {token ? (
            <button
              type="button"
              onClick={openDisplay}
              className="flex items-center gap-1 hover:text-restro-text"
            >
              <IconExternalLink size={14} stroke={iconStroke} /> Open display
            </button>
          ) : null}
          {token ? (
            <button
              type="button"
              onClick={generateToken}
              disabled={busy}
              className="hover:text-restro-text disabled:opacity-40"
            >
              {busy ? "Creating…" : "New token"}
            </button>
          ) : null}
        </div>

        {!token && counterLoading ? (
          <div className="mt-10 flex items-center gap-3 text-restro-text">
            <span className="loading loading-spinner loading-md" />
            <span>Looking for the outlet's board token…</span>
          </div>
        ) : null}

        {!token && !counterLoading ? noTokenPanel : null}

        {token ? (
          <StateBlock
            isLoading={isLoading && !board}
            error={error}
            isEmpty={!isLoading && !error && !hasBoardContent}
            onRetry={mutate}
            loadingText="Loading the board…"
            errorText="Could not load the token board. The token may be out of date."
            emptyText="No open counter or takeaway orders right now."
          >
            {board ? (
              <div className="mt-6 space-y-6">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <div className="rounded-2xl border border-restro-border-green bg-restro-card-bg px-4 py-3 text-restro-text">
                    <p className="text-xs uppercase tracking-wide text-restro-gray">Ready</p>
                    <p className="mt-1 text-3xl font-light">{board.counts?.ready ?? 0}</p>
                  </div>
                  <div className="rounded-2xl border border-restro-border-green bg-restro-card-bg px-4 py-3 text-restro-text">
                    <p className="text-xs uppercase tracking-wide text-restro-gray">
                      Now serving
                    </p>
                    <p className="mt-1 text-3xl font-light">
                      {board.counts?.now_serving ?? 0}
                    </p>
                  </div>
                  <div className="rounded-2xl border border-restro-border-green bg-restro-card-bg px-4 py-3 text-restro-text">
                    <p className="text-xs uppercase tracking-wide text-restro-gray">
                      Preparing
                    </p>
                    <p className="mt-1 text-3xl font-light">
                      {board.counts?.preparing ?? 0}
                    </p>
                  </div>
                </div>

                <section>
                  <div className="flex items-center gap-2 text-restro-text">
                    <IconCheck size={20} stroke={iconStroke} className="text-restro-green" />
                    <h4 className="text-lg font-medium">Ready to collect</h4>
                  </div>
                  {board.ready?.length ? (
                    <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6">
                      {board.ready.map((line) => (
                        <div
                          key={line.token}
                          className="rounded-2xl border border-restro-border-green bg-restro-green/10 px-3 py-5 text-center text-restro-text"
                        >
                          <p className="text-5xl font-light tracking-wider">{line.token}</p>
                          <p className="mt-2 text-xs text-restro-gray">
                            {elapsedLabel(line.elapsed_minutes)} waiting
                          </p>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="mt-2 text-sm text-restro-gray">Nothing ready yet.</p>
                  )}
                </section>

                <section>
                  <div className="flex items-center gap-2 text-restro-text">
                    <IconClock size={20} stroke={iconStroke} className="text-restro-gray" />
                    <h4 className="text-lg font-medium">Preparing</h4>
                  </div>
                  {board.preparing_detail?.length ? (
                    <div className="mt-3 flex flex-wrap gap-2">
                      {board.preparing_detail.map((line) => (
                        <div
                          key={line.token}
                          className="rounded-xl border border-restro-border-green bg-restro-card-bg px-4 py-2 text-center text-restro-text"
                        >
                          <p className="text-2xl font-light tracking-wide">{line.token}</p>
                          <p className="text-[11px] text-restro-gray">
                            {elapsedLabel(line.elapsed_minutes)}
                          </p>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="mt-2 text-sm text-restro-gray">No tokens in the kitchen.</p>
                  )}
                </section>

                {board.now_serving?.length ? (
                  <section>
                    <h4 className="text-lg font-medium text-restro-text">Called to the counter</h4>
                    <div className="mt-3 flex flex-wrap gap-2">
                      {board.now_serving.map((line) => (
                        <div
                          key={`${line.token}-${line.called_at || "called"}`}
                          className="rounded-xl border border-restro-border-green bg-restro-gray px-4 py-2 text-center text-restro-text"
                        >
                          <p className="text-2xl font-light tracking-wide">{line.token}</p>
                          <p className="text-[11px] capitalize text-restro-gray">
                            {line.state || "called"}
                          </p>
                        </div>
                      ))}
                    </div>
                  </section>
                ) : null}

                <p className="text-xs text-restro-gray">
                  Display clock {board.clock?.time || "—"} · Updated{" "}
                  {board.generated_at
                    ? new Date(board.generated_at).toLocaleTimeString()
                    : "just now"}
                </p>
              </div>
            ) : null}
          </StateBlock>
        ) : null}
      </StateBlock>
    </Page>
  );
}
