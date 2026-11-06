import { useCallback, useState } from "react";

/**
 * Controlled dialog state for the POS register.
 *
 * Replaces the imperative `document.getElementById(id).showModal()` /
 * `.close()` calls: each <dialog id> gets `open={isOpen(id)}` and an
 * `onCancel` that closes through the same state, so Escape and clicks stay
 * consistent. The dialog ids are unchanged (Playwright asserts on them).
 */
export function usePosDialogs() {
  const [openDialogs, setOpenDialogs] = useState({});

  const openDialog = useCallback((id) => setOpenDialogs((prev) => ({ ...prev, [id]: true })), []);
  const closeDialog = useCallback((id) => setOpenDialogs((prev) => ({ ...prev, [id]: false })), []);
  const closeAllDialogs = useCallback(() => setOpenDialogs({}), []);
  const isOpen = useCallback((id) => openDialogs[id] === true, [openDialogs]);

  const dialogProps = useCallback(
    (id) => ({
      id,
      open: openDialogs[id] === true,
      onCancel: (event) => {
        if (event?.preventDefault) event.preventDefault();
        closeDialog(id);
      },
    }),
    [openDialogs, closeDialog]
  );

  const closeProps = useCallback(
    (id) => ({
      onClick: () => closeDialog(id),
    }),
    [closeDialog]
  );

  return { openDialog, closeDialog, closeAllDialogs, isOpen, dialogProps, closeProps, openDialogs };
}

export default usePosDialogs;
