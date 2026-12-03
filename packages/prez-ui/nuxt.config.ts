import { fileURLToPath } from "url";
import { dirname, join } from "path";
import tailwindcss from "@tailwindcss/vite";
import pkg from "./package.json";

const currentDir = dirname(fileURLToPath(import.meta.url));

// https://nuxt.com/docs/api/configuration/nuxt-config
export default defineNuxtConfig({
    compatibilityDate: "2024-04-03",
    devtools: { enabled: true },
    modules: ["shadcn-nuxt"],
    css: [
        "prez-components/prez-components.css",
        "~/assets/css/tailwind.css",
        join(currentDir, "app/assets/css/style.css"),
        "~/assets/css/theme.css"
    ],
    shadcn: {
        prefix: "",
        componentDir: "./app/components/ui"
    },
    ssr: false,
    runtimeConfig: {
        app: {
            version: pkg.version,
        },
        public: {
            prezApiEndpoint: "http://localhost:8000",
            prezApiEndpointAlt: "",
            prezApiEndpointAltNames: "",
            prezUtilsTestPath: "/catalogs/ns:catId/collections/ns:colId/items/ns:itemId",
            prezDebug: false,
            prezAllowApiEndpointChange: false,
            prezAutoDetectMarkdown: false,
            prezAutoDetectHtml: false,
            prezProvenancePathMaxLength: 5,
            // spatial pages & maps (OGC API - Features), see docs/spatial.md
            enableSpatial: true,
            mapTileUrl: "https://tile.openstreetmap.org/{z}/{x}/{y}.png",
            mapTileAttribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a> contributors',
            mapMaxZoom: 19,
            mapFeaturesPageSize: 500,
            mapMaxFeatures: 5000
        }
    },
    vite: {
        plugins: [tailwindcss()],
    },
    nitro: {
        esbuild: {
            options: {
                target: "es2020"
            }
        }
    },
});
