<script lang="ts" setup>
/**
 * Prez UI's map: the prez-components MapView rendered client-side only, with the tile layer from runtime config
 * (NUXT_PUBLIC_MAP_TILE_URL, NUXT_PUBLIC_MAP_TILE_ATTRIBUTION, NUXT_PUBLIC_MAP_MAX_ZOOM).
 */
import { MapView, type MapViewProps } from "prez-components";
import type { BBox, GeoJSONFeature } from "prez-lib";

const props = defineProps<MapViewProps>();
const emit = defineEmits<{
    (e: "feature-click", id: string | number, feature: GeoJSONFeature): void;
    (e: "ready"): void;
}>();
const config = useSpatialConfig();
const map = ref<InstanceType<typeof MapView> | null>(null);

defineExpose({
    zoomToFeature: (id: string | number) => map.value?.zoomToFeature(id),
    fitBbox: (bbox: BBox) => map.value?.fitBbox(bbox),
});
</script>

<template>
    <ClientOnly>
        <MapView
            ref="map"
            v-bind="props"
            :tile-url="props.tileUrl || config.tileUrl"
            :attribution="props.attribution || config.attribution"
            :max-zoom="props.maxZoom || config.maxZoom"
            @feature-click="(id: string | number, feature: GeoJSONFeature) => emit('feature-click', id, feature)"
            @ready="emit('ready')"
        />
        <template #fallback>
            <div class="pz-map-placeholder rounded-lg border bg-muted animate-pulse" :style="{ height: props.height || '400px' }" />
        </template>
    </ClientOnly>
</template>
