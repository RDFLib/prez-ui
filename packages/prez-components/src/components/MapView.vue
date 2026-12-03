<script lang="ts" setup>
/**
 * A Leaflet map for GeoJSON features with an OpenStreetMap base map.
 *
 * - Leaflet is loaded with a dynamic import when the component mounts, so this component (and the library)
 *   can be imported during SSR; render it client-side only (e.g. inside Nuxt's <ClientOnly>).
 * - Features are drawn with Leaflet's canvas renderer, which stays responsive with thousands of polygons.
 * - Pass a new `features` array to update the map. If the new array starts with the features already drawn
 *   (e.g. a page of results was appended), only the new features are added.
 * - Lines and polygons too small to see at the current zoom are also drawn as a dot, until you zoom in.
 * - Colours come from the --pz-map-point, --pz-map-line, --pz-map-polygon and --pz-map-highlight CSS variables,
 *   and are read again when the page's theme class changes (e.g. `dark` on <html>).
 */
import { onBeforeUnmount, onMounted, ref, watch } from "vue";
import type * as Leaflet from "leaflet";
import "leaflet/dist/leaflet.css";
import { featuresBbox, geometryBbox, getFeatureId, getFeatureLabel, type BBox, type GeoJSONFeature } from "prez-lib";
import { MapViewProps } from "@/types";
import { OSM_ATTRIBUTION, OSM_MAX_ZOOM, OSM_TILE_URL, MAP_DEFAULT_COLOURS, geometryKind, readMapColours, type GeometryKind, type MapColours } from "@/utils/map";

const props = withDefaults(defineProps<MapViewProps>(), {
    features: () => [],
    bbox: null,
    selectedId: null,
    tileUrl: OSM_TILE_URL,
    attribution: OSM_ATTRIBUTION,
    maxZoom: OSM_MAX_ZOOM,
    height: "400px",
    ariaLabel: "Map",
});

const emit = defineEmits<{
    (e: "feature-click", id: string | number, feature: GeoJSONFeature): void;
    (e: "ready"): void;
}>();

/** the most a "fit to extent" zooms in, so a single point doesn't zoom to street level */
const FIT_MAX_ZOOM = 15;
/** lines and polygons smaller than this many pixels across are also drawn as a dot */
const DOT_MAX_PX = 4;

type FeatureLayer = Leaflet.Path | Leaflet.FeatureGroup;
type Entry = {
    layer: FeatureLayer;
    feature: GeoJSONFeature;
    kind: GeometryKind;
    /** for lines and polygons: the centre and size (degrees, latitude scaled for Mercator) of the bbox */
    centre?: Leaflet.LatLngExpression;
    size?: number;
    /** the dot drawn while the feature is too small to see */
    dot?: Leaflet.CircleMarker;
    dotShown?: boolean;
};

const container = ref<HTMLElement | null>(null);
const loadError = ref("");

let L: typeof Leaflet | null = null;
let map: Leaflet.Map | null = null;
let tiles: Leaflet.TileLayer | null = null;
let featureLayer: Leaflet.GeoJSON | null = null;
let dotLayer: Leaflet.LayerGroup | null = null;
let renderer: Leaflet.Canvas | null = null;
let resizeObserver: ResizeObserver | null = null;
let themeObserver: MutationObserver | null = null;
let disposed = false;
let colours: MapColours = MAP_DEFAULT_COLOURS;

/** layers by feature id */
const entries = new Map<string | number, Entry>();
/** feature ids, assigned before a batch is handed to Leaflet */
const featureIds = new WeakMap<GeoJSONFeature, string | number>();
/** the features currently drawn, in order */
let drawn: GeoJSONFeature[] = [];
let selectedKey: string | number | null = null;

function baseStyle(feature: GeoJSONFeature): Leaflet.PathOptions & { radius?: number } {
    const custom = props.featureStyle?.(feature) || {};
    switch (geometryKind(feature.geometry?.type)) {
        case "point":
            return { radius: 5, color: "#ffffff", weight: 1.5, opacity: 1, fillColor: colours.point, fillOpacity: 0.9, ...custom };
        case "line":
            return { color: colours.line, weight: 2, opacity: 0.9, ...custom };
        default:
            return { color: colours.polygon, weight: 1, opacity: 0.9, fillColor: colours.polygon, fillOpacity: 0.2, ...custom };
    }
}

function selectedStyle(feature: GeoJSONFeature): Leaflet.PathOptions & { radius?: number } {
    switch (geometryKind(feature.geometry?.type)) {
        case "point":
            return { ...baseStyle(feature), radius: 8, fillColor: colours.highlight, fillOpacity: 1, color: "#000000", weight: 2 };
        case "line":
            return { ...baseStyle(feature), color: colours.highlight, weight: 5, opacity: 1 };
        default:
            return { ...baseStyle(feature), color: colours.highlight, weight: 3, opacity: 1, fillColor: colours.highlight, fillOpacity: 0.35 };
    }
}

function dotStyle(entry: Entry, selected: boolean): Leaflet.CircleMarkerOptions {
    const base = baseStyle(entry.feature);
    const colour = (base.fillColor || base.color || colours.polygon) as string;
    return selected
        ? { radius: 6, color: "#000000", weight: 2, opacity: 1, fillColor: colours.highlight, fillOpacity: 1 }
        : { radius: 3, color: colour, weight: 1, opacity: 0.9, fillColor: colour, fillOpacity: 0.7 };
}

function styleEntry(entry: Entry, selected: boolean) {
    (entry.layer as any).setStyle(selected ? selectedStyle(entry.feature) : baseStyle(entry.feature));
    entry.dot?.setStyle(dotStyle(entry, selected));
}

/** shows a dot for each line or polygon that is too small to see at the current zoom, hides the rest */
function updateDots() {
    if (!map || !dotLayer || !L) return;
    const zoom = map.getZoom();
    if (!Number.isFinite(zoom)) return;
    const pxPerDegree = 256 * Math.pow(2, zoom) / 360;
    for (const [id, entry] of entries) {
        if (entry.size === undefined || !entry.centre) continue;
        const show = entry.size * pxPerDegree < DOT_MAX_PX;
        if (show === !!entry.dotShown) continue;
        if (show) {
            if (!entry.dot) {
                entry.dot = L.circleMarker(entry.centre, { renderer: renderer!, ...dotStyle(entry, id === selectedKey) });
                bindFeatureEvents(entry.dot, id, entry.feature);
            } else {
                entry.dot.setStyle(dotStyle(entry, id === selectedKey));
            }
            dotLayer.addLayer(entry.dot);
        } else if (entry.dot) {
            dotLayer.removeLayer(entry.dot);
        }
        entry.dotShown = show;
    }
    if (selectedKey !== null) entries.get(selectedKey)?.dot?.bringToFront();
}

function bindFeatureEvents(layer: Leaflet.Layer, id: string | number, feature: GeoJSONFeature) {
    layer.on("click", (e: Leaflet.LeafletMouseEvent) => {
        L?.DomEvent.stopPropagation(e);
        emit("feature-click", id, feature);
    });
    // the label is set as text, never as HTML
    layer.bindTooltip(() => {
        const span = document.createElement("span");
        span.textContent = labelFor(feature, id);
        return span;
    }, { sticky: true });
}

/** bbox centre and size of a line or polygon, for its dot */
function dotPlacement(feature: GeoJSONFeature): Pick<Entry, "centre" | "size"> {
    const bbox = geometryBbox(feature.geometry);
    if (!bbox) return {};
    const midLat = (bbox[1] + bbox[3]) / 2;
    const latScale = 1 / Math.max(Math.cos(midLat * Math.PI / 180), 0.05);
    return {
        centre: [midLat, (bbox[0] + bbox[2]) / 2],
        size: Math.max(bbox[2] - bbox[0], (bbox[3] - bbox[1]) * latScale),
    };
}

/** re-reads the theme colours and restyles every feature, e.g. after a switch to the dark theme */
function refreshColours() {
    if (!container.value) return;
    const next = readMapColours(container.value);
    if (JSON.stringify(next) === JSON.stringify(colours)) return;
    colours = next;
    for (const [id, entry] of entries) styleEntry(entry, id === selectedKey);
}

function labelFor(feature: GeoJSONFeature, id: string | number): string {
    return (props.featureLabel ? props.featureLabel(feature) : getFeatureLabel(feature)) || String(id);
}

function toLatLngBounds(bbox: BBox): Leaflet.LatLngBoundsExpression {
    return [[bbox[1], bbox[0]], [bbox[3], bbox[2]]];
}

/** fits the view to a [minX, minY, maxX, maxY] lon/lat box */
function fitBbox(bbox: BBox | null | undefined) {
    if (!map || !bbox) return;
    map.fitBounds(toLatLngBounds(bbox), { padding: [16, 16], maxZoom: Math.min(props.maxZoom, FIT_MAX_ZOOM), animate: false });
}

function fitInitialView() {
    if (!map) return;
    const bbox = props.bbox || featuresBbox(drawn);
    if (bbox) {
        fitBbox(bbox);
    } else {
        map.setView([20, 0], 2);
    }
}

function addFeatures(features: GeoJSONFeature[]) {
    if (!featureLayer || features.length === 0) return;
    const offset = drawn.length;
    features.forEach((f, i) => featureIds.set(f, getFeatureId(f, offset + i)));
    drawn = drawn.concat(features);
    // features without a geometry can't be drawn, Leaflet would throw on them
    featureLayer.addData(features.filter(f => f && f.geometry) as any);
    updateDots();
}

function clearFeatures() {
    featureLayer?.clearLayers();
    dotLayer?.clearLayers();
    entries.clear();
    drawn = [];
    selectedKey = null;
}

/** zooms to a drawn feature by id */
function zoomToFeature(id: string | number) {
    const entry = entries.get(id);
    if (!map || !entry || !L) return;
    const layer = entry.layer as any;
    const bounds: Leaflet.LatLngBounds | undefined = layer.getBounds
        ? layer.getBounds()
        : layer.getLatLng ? L.latLngBounds([layer.getLatLng()]) : undefined;
    if (!bounds || !bounds.isValid()) return;
    if (bounds.getNorthEast().equals(bounds.getSouthWest())) {
        map.setView(bounds.getCenter(), Math.max(map.getZoom(), Math.min(props.maxZoom, 13)));
    } else {
        map.fitBounds(bounds, { padding: [32, 32], maxZoom: Math.min(props.maxZoom, FIT_MAX_ZOOM) });
    }
}

function applySelection(zoom: boolean) {
    if (selectedKey !== null) {
        const previous = entries.get(selectedKey);
        if (previous) styleEntry(previous, false);
    }
    selectedKey = props.selectedId ?? null;
    const current = selectedKey !== null ? entries.get(selectedKey) : undefined;
    if (current) {
        styleEntry(current, true);
        current.layer.bringToFront();
        current.dot?.bringToFront();
        if (zoom && !props.noZoomToSelected) zoomToFeature(selectedKey!);
    }
}

onMounted(async () => {
    try {
        const mod = await import("leaflet");
        L = ((mod as any).default ?? mod) as typeof Leaflet;
    } catch (e) {
        loadError.value = "The map could not be loaded.";
        console.error("Failed to load Leaflet", e);
        return;
    }
    if (disposed || !container.value) return;
    const Lf = L;

    colours = readMapColours(container.value);
    renderer = Lf.canvas({ padding: 0.5, tolerance: 6 });
    // whole zoom levels only: fractional zooms scale the tiles and leave hairline gaps between them
    map = Lf.map(container.value, { preferCanvas: true, renderer, maxZoom: props.maxZoom, minZoom: 1 });
    tiles = Lf.tileLayer(props.tileUrl, { attribution: props.attribution, maxZoom: props.maxZoom }).addTo(map);
    Lf.control.scale({ imperial: false }).addTo(map);

    featureLayer = Lf.geoJSON(undefined, {
        style: feature => baseStyle(feature as unknown as GeoJSONFeature),
        pointToLayer: (feature, latlng) => Lf.circleMarker(latlng, { renderer: renderer!, ...baseStyle(feature as unknown as GeoJSONFeature) }),
        onEachFeature: (f, layer) => {
            const feature = f as unknown as GeoJSONFeature;
            const id = featureIds.get(feature);
            if (id === undefined) return;
            const kind = geometryKind(feature.geometry?.type);
            entries.set(id, { layer: layer as FeatureLayer, feature, kind, ...(kind === "point" ? {} : dotPlacement(feature)) });
            bindFeatureEvents(layer, id, feature);
        },
        renderer,
        smoothFactor: 1.5,
    } as Leaflet.GeoJSONOptions).addTo(map);
    // added after the features so the dots are drawn on top
    dotLayer = Lf.layerGroup().addTo(map);
    map.on("zoomend", updateDots);

    addFeatures(props.features);
    fitInitialView();
    updateDots();
    applySelection(false);

    if (typeof ResizeObserver !== "undefined") {
        resizeObserver = new ResizeObserver(() => map?.invalidateSize());
        resizeObserver.observe(container.value);
    }
    if (typeof MutationObserver !== "undefined") {
        // theme switches usually toggle a class (e.g. "dark") or data attribute on <html> or <body>
        themeObserver = new MutationObserver(refreshColours);
        for (const el of [document.documentElement, document.body]) {
            themeObserver.observe(el, { attributes: true, attributeFilter: ["class", "style", "data-theme", "data-mode"] });
        }
    }
    emit("ready");
});

onBeforeUnmount(() => {
    disposed = true;
    resizeObserver?.disconnect();
    themeObserver?.disconnect();
    map?.remove();
    map = null;
    featureLayer = null;
    dotLayer = null;
    entries.clear();
});

watch(() => props.features, next => {
    if (!map) return;
    const list = next || [];
    const isAppend = drawn.length > 0
        && list.length >= drawn.length
        && list[0] === drawn[0]
        && list[drawn.length - 1] === drawn[drawn.length - 1];
    if (isAppend) {
        addFeatures(list.slice(drawn.length));
    } else {
        clearFeatures();
        addFeatures(list);
        if (!props.bbox) fitInitialView();
    }
    applySelection(false);
});

watch(() => props.bbox?.join(","), () => {
    if (props.bbox) fitBbox(props.bbox);
});

watch(() => props.selectedId, () => applySelection(true));

watch(() => [props.tileUrl, props.attribution] as const, ([url, attribution], [, oldAttribution]) => {
    if (!map || !tiles) return;
    tiles.setUrl(url);
    if (attribution !== oldAttribution) {
        map.attributionControl?.removeAttribution(oldAttribution);
        map.attributionControl?.addAttribution(attribution);
    }
});

defineExpose({ zoomToFeature, fitBbox });
</script>

<template>
    <!-- MapView -->
    <div class="pz-map-wrapper">
        <div
            ref="container"
            class="pz-map"
            role="region"
            :aria-label="props.ariaLabel"
            :style="{ height: props.height }"
        />
        <p v-if="loadError" class="pz-map-error text-sm text-muted-foreground mt-2">{{ loadError }}</p>
    </div>
</template>

<style>
.pz-map {
    /* contain Leaflet's z-indexes so the map can't cover menus and dialogs */
    position: relative;
    z-index: 0;
    isolation: isolate;
    width: 100%;
    border-radius: var(--radius, 0.5rem);
    border: 1px solid var(--border, #e5e7eb);
    background: var(--muted, #f3f4f6);
    --pz-map-point: #e11d48;
    --pz-map-line: #2563eb;
    --pz-map-polygon: #7c3aed;
    --pz-map-highlight: #f59e0b;
}
.dark .pz-map {
    --pz-map-point: #fb7185;
    --pz-map-line: #60a5fa;
    --pz-map-polygon: #a78bfa;
    --pz-map-highlight: #fbbf24;
}
.pz-map.leaflet-container {
    font: inherit;
    font-size: 0.75rem;
}
/* dark theme: darken the base map by inverting it (the tiles themselves are unchanged) */
.dark .pz-map .leaflet-tile-pane {
    filter: invert(100%) hue-rotate(180deg) brightness(95%) contrast(90%);
}
.dark .pz-map .leaflet-bar a,
.dark .pz-map .leaflet-bar a:hover {
    background-color: var(--card, #1c1917);
    color: var(--card-foreground, #fafaf9);
    border-bottom-color: var(--border, #44403c);
}
.dark .pz-map .leaflet-control-attribution,
.dark .pz-map .leaflet-control-scale-line {
    background: rgba(28, 25, 23, 0.8);
    color: var(--foreground, #fafaf9);
    border-color: var(--border, #44403c);
}
.dark .pz-map .leaflet-control-attribution a {
    color: var(--link, #60a5fa);
}
.dark .pz-map .leaflet-tooltip {
    background: var(--popover, #1c1917);
    color: var(--popover-foreground, #fafaf9);
    border-color: var(--border, #44403c);
}
</style>
