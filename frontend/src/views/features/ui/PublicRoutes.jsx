import React, { useEffect, useState } from "react";
import { useParams, useSearchParams } from "react-router-dom";
import { IconLoader2 } from "@tabler/icons-react";
import { iconStroke } from "../../../config/config";
import {
  GuestCallWaiterPage,
  PublicBookingPage,
  PublicReservationPage,
} from "./lazyAreas";

/**
 * The public routes of the application.
 *
 * The screens of the guest experience are written so that they can be used
 * inside the QR menu as well as on their own. These adapters give them the
 * information they need when they are mounted directly by the router:
 *
 * - the table of the guest is taken from the query string,
 * - the token of a public booking / reservation is copied from the path into
 *   the query string, because the screens read it from there.
 */

/**
 * A small loader used while the route parameters are synchronised.
 */
function PublicLoading() {
  return (
    <div className="flex min-h-screen w-full items-center justify-center bg-gray-100 dark:bg-black">
      <span
        role="status"
        aria-live="polite"
        className="flex items-center gap-3 text-gray-500"
      >
        <IconLoader2 className="animate-spin" size={22} stroke={iconStroke} />
        <span className="text-sm">Please wait…</span>
      </span>
    </div>
  );
}

/**
 * `/m/:qrcode/call-waiter` — the table is carried by the query string.
 */
export function GuestCallWaiterRoute() {
  const [params] = useSearchParams();
  const tableId = params.get("tableId") || params.get("table") || "";

  return <GuestCallWaiterPage tableId={tableId} />;
}

/**
 * Copy the token of the path into the query string.
 *
 * @param {string} token
 * @param {URLSearchParams} params
 * @param {(next: URLSearchParams) => void} setParams
 */
function useTokenInQuery(token, params, setParams) {
  const [synced, setSynced] = useState(!token);

  useEffect(() => {
    if (!token) {
      setSynced(true);
      return;
    }
    if (params.get("token") === token) {
      setSynced(true);
      return;
    }
    const next = new URLSearchParams(params);
    next.set("token", token);
    setParams(next, { replace: true });
  }, [token, params, setParams]);

  return synced;
}

/**
 * `/book/:token` — the public booking form.
 */
export function PublicBookingRoute() {
  const { token } = useParams();
  const [params, setParams] = useSearchParams();
  const synced = useTokenInQuery(token, params, setParams);

  if (!synced) return <PublicLoading />;
  return <PublicBookingPage />;
}

/**
 * `/reservation/:token` — the reservation of a guest.
 */
export function PublicReservationRoute() {
  const { token } = useParams();
  const [params, setParams] = useSearchParams();
  const synced = useTokenInQuery(token, params, setParams);

  if (!synced) return <PublicLoading />;
  return <PublicReservationPage />;
}

export default GuestCallWaiterRoute;
