/// <reference types="vitest/config" />
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  clearScreen: false,
  // Fixed: `src-tauri/tauri.conf.json` names it. Its own, so that CodeFlow, APIFlow and DBFlow can run beside it.
  server: { port: 1440, strictPort: true, host: "127.0.0.1", watch: { ignored: ["**/src-tauri/**"] } },
  envPrefix: ["VITE_"],
  build: {
    // WKWebView of macOS 13, WebView2 and WebKitGTK 2.40 or later.
    target: ["safari16.4", "chrome111"],
    sourcemap: false,
    chunkSizeWarningLimit: 1200,
  },
  test: {
    environment: "node",
    include: ["src/**/*.test.{ts,tsx}", "scripts/**/*.test.mjs"],
    restoreMocks: true,
  },
});
