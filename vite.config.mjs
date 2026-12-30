import { defineConfig } from "vite";
export default defineConfig({
  build: {
    sourcemap: false,
    rolldownOptions: {
      onwarn(warning, warn) {
        // This browser-only bundle does not use React Server Components.
        if (
          warning.code === "MODULE_LEVEL_DIRECTIVE" &&
          warning.message.includes("use client") &&
          /lucide-react[/\\]dist[/\\]esm[/\\](context|Icon)\.mjs/.test(
            warning.id || warning.message,
          )
        ) return;
        warn(warning);
      },
    },
  },
  server: { host: "127.0.0.1", proxy: { "/api": "http://127.0.0.1:3177" } },
});
