/**
 * Workforce UI building blocks — re-exported from the shared feature primitives,
 * plus workforce-specific Modal and Table helpers.
 */

import React from "react";
import { formatMinor } from "./api";

export {
  LoadingState,
  EmptyState,
  ErrorState,
  Card,
  PrimaryButton,
  GhostButton,
  DangerButton,
  Field,
  inputClass,
  StatusBadge,
} from "../../../components/ui/featurePrimitives";

export function Money({ minor, currency = "INR" }) {
  return <span className="font-mono">{formatMinor(minor, currency)}</span>;
}

export function Modal({ title, onClose, children, footer = null }) {
  return (
    <dialog className="modal modal-open" open>
      <div className="modal-box overflow-y-visible border border-mealy-border-green">
        <h3 className="font-bold text-lg text-mealy-text">{title}</h3>
        <div className="my-4">{children}</div>
        {footer ? <div className="modal-action">{footer}</div> : null}
        <button
          type="button"
          onClick={onClose}
          className="absolute right-4 top-4 rounded-full px-2 text-gray-500 hover:bg-mealy-button-hover"
        >
          ✕
        </button>
      </div>
    </dialog>
  );
}

export function Table({ headers, children, empty = null }) {
  if (empty) return empty;
  return (
    <div className="overflow-x-auto">
      <table className="table table-sm w-full">
        <thead>
          <tr>
            {headers.map((header) => (
              <th key={header}>{header}</th>
            ))}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}
