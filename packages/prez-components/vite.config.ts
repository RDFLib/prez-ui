import { defineConfig } from "vite";
import vue from "@vitejs/plugin-vue";
import { fileURLToPath, URL } from "node:url";
import { resolve } from "path";
import tailwindcss from "@tailwindcss/vite";
import dts from "vite-plugin-dts";

// https://vite.dev/config/
export default defineConfig({
    plugins: [vue(), dts(), tailwindcss()],
    build: {
        lib: {
            entry: resolve(import.meta.dirname, "src/index.ts"),
            name: "prez-components",
            fileName: "prez-components",
        },
        rollupOptions: {
            // leaflet stays external so MapView's dynamic import() remains a separate, lazily loaded chunk
            // in the consuming app (inlineDynamicImports would otherwise evaluate it at import time, breaking SSR)
            external: ["vue", "vue-router", "leaflet"],
            output: {
                globals: {
                    vue: "Vue",
                },
                inlineDynamicImports: true, // turn off chunking
            },
        },
    },
    resolve: {
        alias: {
            "@": fileURLToPath(new URL("./src", import.meta.url))
        }
    },
});
