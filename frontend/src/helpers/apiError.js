import toast from "react-hot-toast";

/**
 * One place that turns an API error into a message a human can read.
 *
 * The backend answers with `{ success: false, code, message, errors? }`, but
 * not every error goes through the API: the network can be down, the request
 * can be aborted or the response can be something else entirely. This module
 * copes with all of them.
 */

/**
 * The message of an API error.
 *
 * @param {unknown} error
 * @param {string} [fallback]
 * @returns {string}
 */
export function getApiErrorMessage(error, fallback = "Something went wrong. Please try again.") {
  if (!error) return fallback;

  const data = error?.response?.data;

  if (typeof data === "string" && data.trim()) return data;
  if (data?.message && typeof data.message === "string" && data.message.trim()) return data.message;

  const fieldErrors = data?.errors;
  if (Array.isArray(fieldErrors) && fieldErrors.length) {
    const first = fieldErrors[0];
    const message = first?.msg || first?.message || first?.detail;
    if (message) return String(message);
  }

  if (error?.message && typeof error.message === "string" && error.message.trim()) {
    return error.message;
  }

  if (error?.code === "ECONNABORTED") return "The request timed out. Please try again.";

  return fallback;
}

/**
 * The machine readable code of an API error.
 *
 * @param {unknown} error
 * @returns {string|null}
 */
export function getApiErrorCode(error) {
  const code = error?.response?.data?.code || error?.code || null;
  return code ? String(code) : null;
}

/**
 * The validation errors of an API error, keyed by field.
 *
 * @param {unknown} error
 * @returns {Record<string, string>}
 */
export function getApiErrorFields(error) {
  const errors = error?.response?.data?.errors;
  if (!Array.isArray(errors)) return {};

  return errors.reduce((accumulator, entry) => {
    const field = entry?.path || entry?.field || entry?.param;
    const message = entry?.msg || entry?.message || entry?.detail;
    if (field && message) accumulator[field] = String(message);
    return accumulator;
  }, {});
}

/**
 * `true` when the request never reached the server.
 *
 * @param {unknown} error
 * @returns {boolean}
 */
export function isNetworkError(error) {
  if (!error) return false;
  if (error?.response) return false;
  return error?.code === "ERR_NETWORK" || error?.message === "Network Error" || !error?.status;
}

/**
 * Show the error of an API call as a toast.
 *
 * @param {unknown} error
 * @param {string} [fallback]
 * @returns {string} The message that was shown.
 */
export function notifyApiError(error, fallback = "Something went wrong. Please try again.") {
  const message = getApiErrorMessage(error, fallback);
  toast.error(message);
  return message;
}

/**
 * Show a success message.
 *
 * @param {string} message
 */
export function notifyApiSuccess(message) {
  if (!message) return null;
  return toast.success(message);
}

/**
 * Show a neutral message.
 *
 * @param {string} message
 */
export function notifyApiInfo(message) {
  if (!message) return null;
  return toast(message);
}

export default getApiErrorMessage;
