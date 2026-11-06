import { useCallback } from "react";
import useSWRMutation from "swr/mutation";
import { mutate as globalMutate } from "swr";
import { getApiErrorMessage, notifyApiError, notifyApiSuccess } from "./apiError";

/**
 * A mutation with the loading / error / success states every screen needs.
 *
 * The hook is a thin wrapper around `useSWRMutation`:
 *
 * ```jsx
 * const { trigger, isLoading, error } = useApiMutation(
 *   (payload) => sharedClient.post("/suppliers", payload),
 *   { successMessage: "Supplier saved" }
 * );
 *
 * await trigger({ name: "Fresh Foods" });
 * ```
 *
 * The `successMessage` is shown as a toast, the error is always readable
 * through `getApiErrorMessage(error)` and `errorMessage`.
 *
 * @param {(payload: any, key: any) => Promise<any>} mutationFn
 * @param {{
 *   successMessage?: string,
 *   errorMessage?: string,
 *   onSuccess?: (data: any) => void,
 *   onError?: (error: unknown) => void,
 *   revalidateKeys?: string[],
 *   onErrorToast?: boolean,
 *   onSuccessToast?: boolean,
 * }} [options]
 */
export default function useApiMutation(mutationFn, options = {}) {
  const {
    successMessage = null,
    errorMessage = "Something went wrong. Please try again.",
    onSuccess = null,
    onError = null,
    revalidateKeys = [],
    onErrorToast = true,
    onSuccessToast = true,
  } = options;

  const { trigger: swrTrigger, data, error, isMutating, reset, mutate } = useSWRMutation(
    mutationFn,
    {
      revalidateOnError: false,
      onSuccess: async (result, key, config) => {
        if (onSuccessToast && successMessage) notifyApiSuccess(successMessage);
        if (onSuccess) onSuccess(result, key, config);
        if (revalidateKeys.length) {
          await Promise.all(revalidateKeys.map((cacheKey) => globalMutate(cacheKey)));
        }
      },
      onError: (caught, key, config) => {
        if (onErrorToast) notifyApiError(caught, errorMessage);
        if (onError) onError(caught, key, config);
      },
    }
  );

  const trigger = useCallback(
    async (payload, ...rest) => {
      try {
        return await swrTrigger(payload, ...rest);
      } catch (caught) {
        // The error is already exposed through `error` and toasted.
        return undefined;
      }
    },
    [swrTrigger]
  );

  return {
    trigger,
    mutate,
    reset,
    data,
    error,
    isLoading: isMutating,
    isMutating,
    /** The message of the last error, ready to be displayed. */
    errorMessage: error ? getApiErrorMessage(error, errorMessage) : null,
  };
}

export { getApiErrorMessage };
