/**
 * Analytics UI building blocks — re-exported from shared sectionPrimitives,
 * plus analytics-specific BooleanBadge.
 */

import React from "react";
import { StatusBadge } from "../../../components/ui/sectionPrimitives";

export {
  Card,
  StatusBadge,
  LoadingState,
  ErrorState,
  EmptyState,
  KeyValueTable,
  SimpleTable,
  Field,
} from "../../../components/ui/sectionPrimitives";

export function BooleanBadge({ value, trueLabel = "Yes", falseLabel = "No" }) {
  return (
    <StatusBadge
      value={value ? trueLabel : falseLabel}
      tone={value ? "bg-emerald-50 text-emerald-700" : "bg-mealy-bg-gray text-mealy-text"}
    />
  );
}
