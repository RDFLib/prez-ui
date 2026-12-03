<script lang="ts" setup>
/**
 * A small map of an object's GeoSPARQL geometries (geo:asWKT, directly or via geo:hasGeometry,
 * geo:hasDefaultGeometry, geo:hasBoundingBox or geo:hasCentroid). Renders nothing when there are none.
 */
import { getNodeGeometries, GEO_PREDICATES, propertyLocalName, type GeoJSONFeature, type PrezFocusNode, type RDFStore } from "prez-lib";
import type { MapFeatureStyle } from "prez-components";

const props = withDefaults(defineProps<{
    term: PrezFocusNode;
    store?: Pick<RDFStore, "getObjects">;
    height?: string;
}>(), {
    height: "280px",
});

const geometries = computed(() => {
    try {
        return getNodeGeometries(props.term, props.store);
    } catch (e) {
        console.error("Unable to read geometries", e);
        return [];
    }
});

const features = computed<GeoJSONFeature[]>(() => geometries.value
    .filter(g => g.geometry)
    .map((g, i) => ({
        type: "Feature",
        id: i,
        geometry: g.geometry,
        properties: { label: propertyLocalName(g.predicate), predicate: g.predicate },
    })));

const problems = computed(() => geometries.value.filter(g => !g.geometry && g.error));

/** bounding boxes are drawn as dashed outlines so they don't hide the real geometry */
function featureStyle(feature: GeoJSONFeature): MapFeatureStyle | undefined {
    return feature.properties?.predicate === GEO_PREDICATES.hasBoundingBox
        ? { dashArray: "6 4", fillOpacity: 0.05, weight: 2 }
        : undefined;
}
</script>

<template>
    <div v-if="features.length || problems.length" class="item-map w-full max-w-3xl">
        <MapView
            v-if="features.length"
            :features="features"
            :height="props.height"
            :feature-style="featureStyle"
            aria-label="Map of this object's geometry"
        />
        <p v-if="features.length" class="mt-1 text-xs text-muted-foreground">
            {{ [...new Set(features.map(f => f.properties?.label))].join(', ') }}
        </p>
        <p v-for="(problem, i) in problems" :key="i" class="mt-1 text-xs text-muted-foreground">
            A geometry ({{ propertyLocalName(problem.predicate) }}) can't be shown on the map: {{ problem.error }}
        </p>
    </div>
</template>
