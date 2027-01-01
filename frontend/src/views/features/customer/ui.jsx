/**
 * Customer UI building blocks — StateBlock re-exported from shared components/ui.
 */

import React from "react";

export { StateBlock } from "../../../components/ui/StateBlock";

export function StatusBadge({ status, label }) {
  const value = String(status || "").toLowerCase();
  const tone =
    {
      active: "badge-success",
      completed: "badge-success",
      ready: "badge-success",
      confirmed: "badge-info",
      in_preparation: "badge-warning",
      preparing: "badge-warning",
      pending: "badge-warning",
      created: "badge-ghost",
      cancelled: "badge-error",
      failed: "badge-error",
      expired: "badge-ghost",
      blocked: "badge-ghost",
      inactive: "badge-ghost",
    }[value] || "badge-ghost";

  return <span className={`badge badge-sm ${tone}`}>{label || value}</span>;
}

export function Field({ id, label, type = "text", value, onChange, placeholder, hint }) {
  return (
    <div>
      <label className="mb-1 block text-gray-500 text-sm" htmlFor={id}>
        {label}
      </label>
      <input
        id={id}
        type={type}
        className="text-sm w-full rounded-lg px-4 py-2 border border-mealy-border-green bg-transparent"
        value={value ?? ""}
        placeholder={placeholder}
        onChange={(event) => onChange(event.target.value)}
      />
      {hint ? <p className="mt-1 text-xs text-mealy-gray">{hint}</p> : null}
    </div>
  );
}
