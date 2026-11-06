import React, { createContext, useState, useEffect } from 'react';
import socket, { initSocket } from '../utils/socket';
import { getUserDetailsInLocalStorage } from '../helpers/UserDetails';

const SocketContext = createContext(null);

/**
 * Registered by POSPage so a `menu_updated` socket event (a price, tax or
 * recipe change on the server) refreshes the till's master data instead of
 * showing a stale menu for up to the cache window.
 */
let onMenuUpdatedHandler = null;
export function setMenuUpdatedHandler(handler) {
  onMenuUpdatedHandler = handler ?? null;
}

async function invalidateMasterDataCache(tenantId) {
  const user = getUserDetailsInLocalStorage();
  if (!user || String(user.tenant_id) !== String(tenantId)) return;
  try {
    const cache = await caches.open("restropro-master-data");
    const keys = await cache.keys();
    await Promise.all(
      keys
        .filter((req) => {
          try {
            const u = new URL(req.url);
            return (
              u.pathname === "/api/v1/pos/init" ||
              u.pathname.startsWith("/api/v1/menu-items") ||
              u.pathname.startsWith("/api/v1/settings")
            );
          } catch (error) {
            return false;
          }
        })
        .map((req) => cache.delete(req))
    );
  } catch (error) {
    console.warn("[menu_updated] cache invalidation failed:", error.message);
  }
}

const SocketProvider = ({ children }) => {
  const [isSocketConnected, setIsSocketConnected] = useState(false);

  useEffect(() => {
    initSocket();

    socket.on('connect', () => {
      const user = getUserDetailsInLocalStorage();
      if(user) {
        socket.emit("authenticate", user.tenant_id);
      }
      setIsSocketConnected(true)
    });
    socket.on('disconnect', () => setIsSocketConnected(false));

    socket.on("menu_updated", (payload) => {
      if (!payload || !payload.tenant_id) return;
      invalidateMasterDataCache(payload.tenant_id).then(() => {
        if (onMenuUpdatedHandler) onMenuUpdatedHandler();
      });
    });

    // Cleanup function to disconnect on unmount
    return () => socket.disconnect();
  }, []);

  return (
    <SocketContext.Provider value={{ socket, isSocketConnected }}>
      {children}
    </SocketContext.Provider>
  );
};

export { SocketContext, SocketProvider };
