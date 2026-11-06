import React from "react";
import toast, { Toaster } from "react-hot-toast";
import { IconAlertTriangle, IconCircleCheck, IconInfoCircle, IconLoader2 } from "@tabler/icons-react";
import { iconStroke } from "../../config/config";

/**
 * Thin wrappers around `react-hot-toast` so that every screen of the
 * application shows the same feedback.
 *
 * ```jsx
 * import { notifySuccess, notifyError } from "../components/ui";
 *
 * notifySuccess("Supplier saved");
 * notifyError(error, "Could not save the supplier");
 * ```
 */

/**
 * Show a success message.
 * @param {string} message
 */
export function notifySuccess(message) {
  return toast.success(message);
}

/**
 * Show an error message.
 * @param {string} message
 */
export function notifyError(message) {
  return toast.error(message);
}

/**
 * Show an informational message.
 * @param {string} message
 */
export function notifyInfo(message) {
  return toast(message, { icon: <IconInfoCircle size={18} stroke={iconStroke} /> });
}

/**
 * Show a warning message.
 * @param {string} message
 */
export function notifyWarning(message) {
  return toast(message, { icon: <IconAlertTriangle size={18} stroke={iconStroke} /> });
}

/**
 * Show a loading message. The returned id dismisses it.
 * @param {string} [message]
 */
export function notifyLoading(message = "Please wait…") {
  return toast.loading(message, { icon: <IconLoader2 className="animate-spin" size={18} stroke={iconStroke} /> });
}

/**
 * Replace a loading message with a success one.
 * @param {string|number} toastId
 * @param {string} message
 */
export function notifyLoaded(toastId, message) {
  if (!toastId) return null;
  toast.dismiss(toastId);
  return toast.success(message, { icon: <IconCircleCheck size={18} stroke={iconStroke} /> });
}

/**
 * Replace a loading message with an error one.
 * @param {string|number} toastId
 * @param {string} message
 */
export function notifyFailed(toastId, message) {
  if (!toastId) return null;
  toast.dismiss(toastId);
  return toast.error(message, { icon: <IconAlertTriangle size={18} stroke={iconStroke} /> });
}

/**
 * The toaster of the application.
 *
 * `src/components/MyToaster.jsx` already renders the global toaster; this
 * component is here for the screens that need their own, isolated toaster.
 */
export function ToastViewport({ position = "top-right" }) {
  return (
    <Toaster
      position={position}
      toastOptions={{
        duration: 4000,
        className:
          "!rounded-xl !border !border-restro-border-green !bg-background !text-restro-text !shadow-lg",
        success: { iconTheme: { primary: "#70B56A", secondary: "#fff" } },
        error: { iconTheme: { primary: "#dc2626", secondary: "#fff" } },
      }}
    />
  );
}

export { toast };
export default ToastViewport;
