/**
 * Payments UI building blocks — re-exported from the shared feature primitives,
 * plus payment-specific Money and ModeBadge helpers.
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

export function ModeBadge({ mode }) {
  const sandbox = mode !== "live";
  return (
    <span className={`badge badge-sm ${sandbox ? "badge-warning" : "badge-info"}`}>
      {sandbox ? "Sandbox" : "Live"}
    </span>
  );
}
