/**
 * The shared UI system of RestroPro.
 *
 * Every new screen builds on these building blocks so that the whole
 * application looks and behaves the same way:
 *
 * - `DataTable` — sortable, searchable, paginated table with the loading,
 *   empty and error states.
 * - `Form` / `FormField` — forms with labels, hints, errors and validation.
 * - `Modal` / `ConfirmDialog` / `Drawer` — overlays with a focus trap.
 * - `StatusBadge` — the colour and the label of a domain status.
 * - `Money` — an amount of money in minor units.
 * - `PageHeader`, `StatCard`, `Tabs`, `Toast` — the chrome of a screen.
 * - `CurrencyInput`, `QuantityInput`, `DateTimeInput`, `Select`, `Toggle`,
 *   `SearchInput` — the inputs of a form.
 */

export { default as DataTable, sortRows, cellText } from "./DataTable";
export { default as Drawer } from "./Drawer";
export {
  default as Form,
  FormField,
  FormActions,
  PrimaryButton,
  SecondaryButton,
  DangerButton,
} from "./Form";
export { default as Modal, ConfirmDialog } from "./Modal";
export { default as Money } from "./Money";
export { default as PageHeader } from "./PageHeader";
export { default as StatCard } from "./StatCard";
export { default as StatusBadge } from "./StatusBadge";
export { EmptyState, ErrorState, LoadingState } from "./States";
export { default as Tabs, TabPanel } from "./Tabs";
export {
  notifyError,
  notifyFailed,
  notifyInfo,
  notifyLoaded,
  notifyLoading,
  notifySuccess,
  notifyWarning,
  ToastViewport,
  toast,
} from "./Toast";
export {
  CurrencyInput,
  DateTimeInput,
  QuantityInput,
  SearchInput,
  Select,
  Toggle,
} from "./inputs";
export {
  STATUS_DOMAINS,
  STATUS_MAP,
  STATUS_TONES,
  getStatusBadgeClass,
  getStatusMeta,
  humanizeStatus,
  normalizeStatus,
} from "./statusMap";
export { default as useFocusTrap, getFocusableElements } from "./useFocusTrap";
