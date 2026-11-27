import { defineConfig, lazyPlugins } from "vite-plus";
import vue from "@vitejs/plugin-vue";
import tailwindcss from "@tailwindcss/vite";

/**
 * Backend origin for the dev proxy.
 *
 * The API is served under `/api` on the same origin as the SPA in production,
 * so both proxies below keep paths intact — they must NOT rewrite the prefix,
 * because the backend routes are registered as `/api/...` (including the
 * WebSocket at `/api/ws`). Rewriting `/api/ws` -> `/ws` made every socket
 * handshake 404.
 */
const BACKEND = "http://127.0.0.1:9000";

export default defineConfig({
  fmt: {},
  lint: {
    jsPlugins: [{ name: "vite-plus", specifier: "vite-plus/oxlint-plugin" }],
    rules: { "vite-plus/prefer-vite-plus-imports": "error" },
    options: { typeAware: true, typeCheck: true },
  },
  plugins: lazyPlugins(() => [vue(), tailwindcss()]),
  server: {
    proxy: {
      // WebSocket upgrade. Must come first so it is not swallowed by `/api`.
      "/api/ws": {
        target: BACKEND.replace(/^http/, "ws"),
        ws: true,
        changeOrigin: true,
      },
      // Everything else under /api.
      "/api": {
        target: BACKEND,
        changeOrigin: true,
      },
    },
  },
});
