import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { VitePWA } from "vite-plugin-pwa";

// https://vitejs.dev/config/
export default defineConfig({
  build: {
    rollupOptions: {
      output: {
        // The vendor libraries change far less often than the screens of the
        // application — keeping them in their own chunks makes the browser
        // cache them across releases.
        manualChunks: {
          react: ["react", "react-dom", "react-router-dom"],
          charts: ["apexcharts", "react-apexcharts"],
          sheets: ["xlsx", "papaparse"],
          pdf: ["@react-pdf/renderer"],
        },
      },
    },
  },
  plugins: [
    react(),
    VitePWA({
      registerType: "autoUpdate",
      includeAssets: [
        "favicon.png",
        "logo.png",
        "logo_192.png",
        "apple-touch-icon.png",
        "pwa-64x64.png",
        "pwa-192x192.png",
        "pwa-512x512.png",
        "pwa-512x512-maskable.png",
        "pwa-screenshot-mobile.png",
        "pwa-screenshot-desktop.png",
        "offline.html",
      ],
      manifest: {
        id: "/",
        name: "RestroPro — Restaurant POS",
        short_name: "RestroPro",
        description:
          "Manage Your Restaurant, Cafe, Hotel, Bar, Food Truck, Stall, any food store.",
        lang: "en",
        dir: "ltr",
        theme_color: "#70B56A",
        background_color: "#ECF1EB",
        display: "standalone",
        orientation: "any",
        scope: "/",
        categories: ["business", "food", "productivity"],
        icons: [
          {
            src: "/pwa-64x64.png",
            sizes: "64x64",
            type: "image/png",
            purpose: "any",
          },
          {
            src: "/pwa-192x192.png",
            sizes: "192x192",
            type: "image/png",
            purpose: "any",
          },
          {
            src: "/pwa-512x512.png",
            sizes: "512x512",
            type: "image/png",
            purpose: "any",
          },
          {
            src: "/pwa-512x512-maskable.png",
            sizes: "512x512",
            type: "image/png",
            purpose: "maskable",
          },
        ],
        screenshots: [
          {
            src: "/pwa-screenshot-mobile.png",
            sizes: "390x844",
            type: "image/png",
            form_factor: "narrow",
            label: "The point of sale on a phone",
          },
          {
            src: "/pwa-screenshot-desktop.png",
            sizes: "1280x800",
            type: "image/png",
            form_factor: "wide",
            label: "The dashboard on a desktop",
          },
        ],
        shortcuts: [
          {
            name: "Point of sale",
            short_name: "POS",
            description: "Open the point of sale and take an order",
            url: "/dashboard/pos",
            icons: [{ src: "/pwa-192x192.png", sizes: "192x192", type: "image/png" }],
          },
          {
            name: "Kitchen display",
            short_name: "KDS",
            description: "Open the kitchen display",
            url: "/dashboard/kitchen",
            icons: [{ src: "/pwa-192x192.png", sizes: "192x192", type: "image/png" }],
          },
          {
            name: "Orders",
            short_name: "Orders",
            description: "Open the live orders",
            url: "/dashboard/orders",
            icons: [{ src: "/pwa-192x192.png", sizes: "192x192", type: "image/png" }],
          },
          {
            name: "Dashboard",
            short_name: "Dashboard",
            description: "Open the dashboard of today",
            url: "/dashboard/home",
            icons: [{ src: "/pwa-192x192.png", sizes: "192x192", type: "image/png" }],
          },
        ],
      },
      workbox: {
        // The application shell is bigger than the 2 MiB default of Workbox.
        maximumFileSizeToCacheInBytes: 6 * 1024 * 1024,
        globPatterns: ["**/*.{js,css,html,ico,png,svg,webp,woff,woff2,json}"],
        globIgnores: ["**/node_modules/**/*", "sw.js", "workbox-*.js"],
        cleanupOutdatedCaches: true,
        clientsClaim: true,
        skipWaiting: true,
        navigateFallback: "/index.html",
        navigateFallbackDenylist: [/^\/api\//, /^\/m\//, /^\/superadmin/, /^\/book/, /^\/reservation/],
        runtimeCaching: [
          {
            // The master data of the terminal: the menu, the categories, the
            // tables and the settings. Stale-while-revalidate: the till keeps
            // showing the last known master data offline, but a price change
            // reaches the terminal within one sync window (maxAgeSeconds) and
            // immediately on a `menu_updated` socket event.
            urlPattern: ({ url, request }) =>
              request.method === "GET" &&
              (url.pathname === "/api/v1/pos/init" ||
                url.pathname.startsWith("/api/v1/menu-items") ||
                url.pathname.startsWith("/api/v1/settings")),
            handler: "StaleWhileRevalidate",
            options: {
              cacheName: "restropro-master-data",
              expiration: { maxEntries: 60, maxAgeSeconds: 60 * 60 },
              cacheableResponse: { statuses: [0, 200] },
            },
          },
          {
            // The sync protocol is never cached: a stale cursor or a stale
            // snapshot would make the terminal believe the server is behind.
            urlPattern: ({ url, request }) =>
              request.method === "GET" &&
              (url.pathname.startsWith("/api/v1/sync") ||
                url.pathname.startsWith("/api/v1/branch-sync")),
            handler: "NetworkOnly",
            options: { cacheName: "restropro-sync-protocol" },
          },
          {
            // The API of the application: network first, the last known
            // answer is served when the connection is gone.
            urlPattern: ({ url, request }) =>
              request.method === "GET" &&
              url.pathname.startsWith("/api/v1/") &&
              url.pathname.endsWith("/dashboard"),
            handler: "NetworkFirst",
            options: {
              cacheName: "restropro-api-dashboard",
              networkTimeoutSeconds: 4,
              expiration: { maxEntries: 30, maxAgeSeconds: 60 * 60 * 12 },
              cacheableResponse: { statuses: [0, 200] },
            },
          },
          {
            // The reads of the API — network first, cached in the background.
            urlPattern: ({ url, request }) =>
              request.method === "GET" &&
              url.pathname.startsWith("/api/v1/") &&
              url.pathname.includes("/dashboard"),
            handler: "NetworkFirst",
            options: {
              cacheName: "restropro-api-reads",
              networkTimeoutSeconds: 4,
              expiration: { maxEntries: 120, maxAgeSeconds: 60 * 60 * 24 },
              cacheableResponse: { statuses: [0, 200] },
            },
          },
          {
            // Every other read of the API.
            urlPattern: ({ url, request }) =>
              request.method === "GET" && url.pathname.startsWith("/api/v1/"),
            handler: "NetworkFirst",
            options: {
              cacheName: "restropro-api",
              networkTimeoutSeconds: 5,
              expiration: { maxEntries: 200, maxAgeSeconds: 60 * 60 * 24 },
              cacheableResponse: { statuses: [0, 200] },
            },
          },
          {
            // The writes are never cached: they are authenticated and they
            // change the state of the tenant.
            urlPattern: ({ url, request }) =>
              url.pathname.startsWith("/api/") && request.method !== "GET",
            handler: "NetworkOnly",
            options: { cacheName: "restropro-api-writes" },
          },
          {
            // The translations of the interface.
            urlPattern: ({ url }) => url.pathname.startsWith("/locales/"),
            handler: "StaleWhileRevalidate",
            options: {
              cacheName: "restropro-locales",
              expiration: { maxEntries: 20, maxAgeSeconds: 60 * 60 * 24 * 30 },
              cacheableResponse: { statuses: [0, 200] },
            },
          },
          {
            // The images and the fonts of the application.
            urlPattern: ({ request }) =>
              request.destination === "image" || request.destination === "font",
            handler: "CacheFirst",
            options: {
              cacheName: "restropro-assets",
              expiration: { maxEntries: 120, maxAgeSeconds: 60 * 60 * 24 * 30 },
              cacheableResponse: { statuses: [0, 200] },
            },
          },
        ],
      },
      devOptions: {
        enabled: false,
        type: "module",
      },
    }),
  ],
});
