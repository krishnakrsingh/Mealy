/**
 * DataOps UI building blocks — re-exported from shared sectionPrimitives,
 * plus formatBytes and formatDate helpers.
 */

export {
  Card,
  StatusBadge,
  LoadingState,
  ErrorState,
  EmptyState,
  SimpleTable,
  Field,
} from "../../../components/ui/sectionPrimitives";

export function formatBytes(bytes) {
  const value = Number(bytes || 0);
  if (!value) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  const index = Math.min(Math.floor(Math.log(value) / Math.log(1024)), units.length - 1);
  return `${(value / 1024 ** index).toFixed(index === 0 ? 0 : 1)} ${units[index]}`;
}

export function formatDate(value) {
  if (!value) return "—";
  try {
    return new Date(value).toLocaleString();
  } catch (error) {
    return String(value);
  }
}
