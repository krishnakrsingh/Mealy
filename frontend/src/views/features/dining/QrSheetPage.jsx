/**
 * QR sheet — the printable A4 table and counter sheets of an outlet.
 *
 * The backend renders the QR images as data URLs, so the preview and the print
 * view are the same thing. The print stylesheet hides the app chrome and leaves
 * only the sheet on the page.
 */

import React, { useEffect, useMemo, useState } from "react";
import Page from "../../../components/Page";
import {
  IconDownload,
  IconPrinter,
  IconQrcode,
  IconRefresh,
} from "@tabler/icons-react";
import { iconStroke } from "../../../config/config";
import { useOutlets } from "../core/api";
import { useQrSheet } from "./api";
import { StateBlock } from "./ui";

const PRINT_STYLES = `
@media print {
  body * { visibility: hidden !important; }
  #qr-sheet-print, #qr-sheet-print * { visibility: visible !important; }
  #qr-sheet-print {
    position: absolute;
    inset: 0 auto auto 0;
    width: 100%;
    margin: 0;
    padding: 12mm;
    background: #ffffff !important;
  }
  @page { size: A4; margin: 0; }
}
`;

function safeFileName(value) {
  return String(value || "qr")
    .trim()
    .replace(/[^a-z0-9-_]+/gi, "-")
    .replace(/^-+|-+$/g, "")
    .toLowerCase();
}

export default function QrSheetPage() {
  const { data: outlets, isLoading: outletsLoading, error: outletsError } = useOutlets();
  const [outletId, setOutletId] = useState("");
  const [mode, setMode] = useState("tables");

  const { data, cards, error, isLoading, mutate } = useQrSheet(outletId, mode);

  useEffect(() => {
    if (!outlets.length) return;
    setOutletId((current) => current || String(outlets[0].id));
  }, [outlets]);

  const outletName = data?.outlet?.name || "";
  const sheetTitle =
    mode === "counter" ? "Counter QR sheet" : "Table QR sheet";

  const modeButton = (value, label) => {
    const active = mode === value;
    return (
      <button
        type="button"
        key={value}
        onClick={() => setMode(value)}
        className={`rounded-lg border px-3 py-2 text-sm transition ${
          active
            ? "border-restro-border-green bg-restro-green text-white"
            : "border-restro-border-green bg-restro-gray text-restro-text hover:bg-restro-button-hover"
        }`}
      >
        {label}
      </button>
    );
  };

  const body = useMemo(() => {
    if (!cards.length) return null;
    return (
      <div
        id="qr-sheet-print"
        className="mx-auto mt-6 w-full max-w-[210mm] rounded-lg bg-white p-[10mm] text-gray-900 shadow-lg"
      >
        <div className="mb-6 text-center">
          <p className="text-2xl font-semibold tracking-wide">
            {outletName || "Outlet"}
          </p>
          <p className="mt-1 text-sm text-gray-600">{sheetTitle}</p>
        </div>
        <div className="grid grid-cols-2 gap-[8mm]">
          {cards.map((card, index) => (
            <div
              key={`${card.title}-${index}`}
              className="break-inside-avoid rounded-lg border border-gray-300 px-4 py-5 text-center"
            >
              <p className="text-lg font-semibold leading-tight">{card.title}</p>
              {card.floor ? (
                <p className="mt-1 text-xs text-gray-500">{card.floor}</p>
              ) : null}
              <img
                src={card.qr_data_url}
                alt={`QR code for ${card.title}`}
                className="mx-auto mt-3 h-40 w-40"
              />
              <p className="mt-3 truncate text-[10px] text-gray-500">
                {card.menu_url}
              </p>
            </div>
          ))}
        </div>
        <p className="mt-6 text-center text-[10px] text-gray-400">
          Scan to open the menu. Two cards per row, A4, ready to cut.
        </p>
      </div>
    );
  }, [cards, outletName, sheetTitle]);

  return (
    <Page className="px-8 py-6">
      <style>{PRINT_STYLES}</style>

      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h3 className="text-3xl font-light text-restro-text">QR sheets</h3>
          <p className="mt-1 text-sm text-restro-gray">
            Printable A4 QR cards for every table, or one counter sheet for walk-ins.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {outlets.length ? (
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
          ) : null}
          <button
            type="button"
            onClick={() => mutate()}
            className="flex items-center gap-1 rounded-lg border border-restro-border-green bg-restro-gray px-3 py-2 text-sm text-restro-text hover:bg-restro-button-hover"
          >
            <IconRefresh size={18} stroke={iconStroke} /> Refresh
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            disabled={!cards.length}
            className="flex items-center gap-1 rounded-lg border border-restro-border-green bg-restro-green px-3 py-2 text-sm text-white hover:bg-restro-green-button-hover disabled:opacity-40"
          >
            <IconPrinter size={18} stroke={iconStroke} /> Print
          </button>
        </div>
      </div>

      <div className="mt-5 flex flex-wrap items-center gap-2">
        {modeButton("tables", "Table sheet")}
        {modeButton("counter", "Counter sheet")}
        <span className="ml-1 flex items-center gap-1 text-xs text-restro-gray">
          <IconQrcode size={14} stroke={iconStroke} />
          {cards.length} card{cards.length === 1 ? "" : "s"}
        </span>
      </div>

      <StateBlock
        isLoading={outletsLoading || isLoading}
        error={outletsError || error}
        isEmpty={!outletsLoading && !outletsError && outlets.length === 0}
        onRetry={mutate}
        loadingText="Rendering the QR sheet…"
        errorText={
          mode === "counter"
            ? "Could not render the counter sheet. A store QR code must be set up first."
            : "Could not render the table sheet."
        }
        emptyText="Add an outlet before printing QR sheets."
      >
        {!cards.length ? (
          <div className="mt-10 rounded-2xl border border-dashed border-restro-border-green p-12 text-center">
            <IconQrcode
              size={42}
              stroke={iconStroke}
              className="mx-auto text-restro-gray"
            />
            <p className="mt-4 text-restro-text">
              {mode === "counter"
                ? "The counter sheet is empty. Check the store QR code and try again."
                : "No tables have a QR token yet. Add tables to the floor plan first."}
            </p>
          </div>
        ) : (
          <>
            {body}
            <div className="mx-auto mt-4 flex max-w-[210mm] flex-wrap justify-end gap-2">
              {cards.map((card, index) => (
                <a
                  key={`${card.title}-download-${index}`}
                  href={card.qr_data_url}
                  download={`${safeFileName(outletName)}-${safeFileName(card.title)}.png`}
                  className="flex items-center gap-1 rounded-lg border border-restro-border-green bg-restro-gray px-3 py-2 text-xs text-restro-text hover:bg-restro-button-hover"
                >
                  <IconDownload size={14} stroke={iconStroke} />
                  {card.title}
                </a>
              ))}
            </div>
          </>
        )}
      </StateBlock>
    </Page>
  );
}
