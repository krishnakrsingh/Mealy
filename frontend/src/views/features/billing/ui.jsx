/**
 * Billing UI building blocks — re-exported from the shared feature primitives.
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
