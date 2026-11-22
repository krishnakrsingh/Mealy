import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { VitePWA } from "vite-plugin-pwa";

// `npm run stub` (dev + Playwright) listens on 3000; only the prod compose API
// is on 8080. Keep the dev proxy pointed at the dev backend by default.
const proxyTarget = process.env.VITE_BACKEND_PROXY_TARGET || "http://localhost:3000";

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
        globIgnores: [
          "**/node_modules/**/*", "sw.js", "workbox-*.js",
          // On-demand / large libraries and screens: fetch on first use
          // instead of taxing every POS terminal with ~1 MB of extra JS.
          "assets/charts-*.js", "assets/sheets-*.js", "assets/pdf-*.js",
          "assets/*Page-*.js", "assets/reportExports-*.js",
          "test-checklist.html", "pwa-screenshot-*.png",
          "locales/*/translation.json",
        ],
        cleanupOutdatedCaches: true,
        clientsClaim: true,
        skipWaiting: true,
        navigateFallback: "/index.html",
        navigateFallbackDenylist: [/^\/api\//, /^\/m\//, /^\/superadmin/, /^\/book/, /^\/reservation/],
        runtimeCaching: [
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
            // N1 / FE-04: everything under /api/v1/ is NetworkOnly. All of
            // these responses are authenticated and per-tenant personal data
            // (including the so-called master data: /pos/init, /menu-items and
            // /settings), so none of them may ever be served from cache — a
            // stale hit or a leak across tenants on a shared terminal would
            // expose one tenant's settings and pricing to the next operator.
            // Only locales and static assets are cached.
            urlPattern: ({ url, request }) =>
              request.method === "GET" && url.pathname.startsWith("/api/v1/"),
            handler: "NetworkOnly",
            options: { cacheName: "restropro-api-networkonly" },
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
  server: {
    port: 5173,
    proxy: {
      "/api": {
        target: proxyTarget,
        changeOrigin: true,
        secure: false,
      },
      "/uploads": {
        target: proxyTarget,
        changeOrigin: true,
        secure: false,
      },
      "/socket.io": {
        target: proxyTarget,
        ws: true,
        changeOrigin: true,
      },
    },
  },
});
