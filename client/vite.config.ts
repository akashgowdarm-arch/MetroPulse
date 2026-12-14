import path from "node:path";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { VitePWA } from "vite-plugin-pwa";

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      registerType: "autoUpdate",
      includeAssets: ["favicon.svg"],
      workbox: {
        // Never intercept API calls, auth cookies, or signed private document streams
        navigateFallbackDenylist: [/^\/api\//, /^\/safety\/share(?:[/?]|$)/],
        runtimeCaching: [
          {
            urlPattern: ({ url }) => url.pathname.startsWith("/api/"),
            handler: "NetworkOnly",
          },
        ],
      },
      manifest: {
        name: "MetroPulse — Mobility Intelligence",
        short_name: "MetroPulse",
        description:
          "AI-Powered Mobility Intelligence and Last-Mile Connectivity Platform for Bengaluru Namma Metro",
        theme_color: "#070B14",
        background_color: "#070B14",
        display: "standalone",
        start_url: "/",
        icons: [
          {
            src: "favicon.svg",
            sizes: "any",
            type: "image/svg+xml",
            purpose: "any maskable",
          },
        ],
      },
    }),
  ],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
  server: {
    headers: { "Referrer-Policy": "no-referrer", "Cache-Control": "no-store" },
    host: "127.0.0.1",
    port: 5173,
  },
  preview: {
    headers: { "Referrer-Policy": "no-referrer", "Cache-Control": "no-store" },
    host: "127.0.0.1",
    port: 5173,
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks: {
          "vendor-react": ["react", "react-dom", "react-router-dom"],
          "vendor-query": ["@tanstack/react-query", "axios"],
          "vendor-motion": ["framer-motion"],
        },
      },
    },
  },
});
