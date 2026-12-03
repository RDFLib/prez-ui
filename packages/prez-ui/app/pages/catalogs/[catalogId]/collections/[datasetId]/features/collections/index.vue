<script lang="ts" setup>
/** The dataset's feature collections, with an overview map of their extents */
import { ExternalLink } from "lucide-vue-next";
import {
    bboxToFeature,
    bboxUnion,
    getCollectionBbox,
    getFeatureCollections,
    getFeaturesPaths,
    joinUrl,
    withQuery,
    type GeoJSONFeature,
    type OgcCollection,
} from "prez-lib";
import type { MapFeatureStyle } from "prez-components";

/** colours for the collection extents, readable on the light and dark base maps */
const PALETTE = ["#2563eb", "#db2777", "#16a34a", "#ea580c", "#7c3aed", "#0891b2", "#ca8a04", "#4b5563"];

const apiEndpoint = useGetPrezAPIEndpoint();
const { params, paths } = useFeaturesRoute();

const { data, status, error } = useFeaturesResource(
    computed(() => joinUrl(apiEndpoint, paths.value.collections)),
    () => getFeatureCollections(apiEndpoint, paths.value.collections),
);

const breadcrumb = useFeaturesBreadcrumb(computed(() => [
    { label: "collections", segment: "collections", url: paths.value.collections },
]));

const collections = computed<OgcCollection[]>(() => data.value?.collections || []);
const colour = (index: number) => PALETTE[index % PALETTE.length]!;

const extents = computed<GeoJSONFeature[]>(() => collections.value.flatMap((c, index) => {
    const bbox = getCollectionBbox(c);
    return bbox ? [bboxToFeature(bbox, c.id, { title: c.title || c.id, index })] : [];
}));
const overall = computed(() => bboxUnion(collections.value.map(getCollectionBbox)));

const selectedId = ref<string | number | null>(null);

function extentStyle(feature: GeoJSONFeature): MapFeatureStyle {
    const c = colour(feature.properties?.index ?? 0);
    return { color: c, fillColor: c, fillOpacity: 0.06, weight: 2, dashArray: "6 4" };
}

function collectionPaths(collectionId: string) {
    return getFeaturesPaths({ ...params.value, collectionId });
}

function formatBbox(c: OgcCollection) {
    const b = getCollectionBbox(c);
    return b ? b.map(n => n.toFixed(3)).join(", ") : undefined;
}

function onMapSelect(id: string | number) {
    selectedId.value = id;
    document.getElementById(`collection-${String(id)}`)?.scrollIntoView({ block: "nearest", behavior: "smooth" });
}
</script>

<template>
    <FeaturesPageLayout :breadcrumb="breadcrumb" title="Feature collections">
        <Message v-if="error" severity="error" :text="error" />
        <Loading v-else-if="status === 'pending'" variant="list" />
        <div v-else-if="data" class="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div class="lg:order-2">
                <MapView
                    :features="extents"
                    :bbox="overall"
                    :selected-id="selectedId"
                    :feature-style="extentStyle"
                    :feature-label="(f: GeoJSONFeature) => f.properties?.title"
                    no-zoom-to-selected
                    height="420px"
                    aria-label="Map of the feature collections' extents"
                    @feature-click="onMapSelect"
                />
                <p class="mt-1 text-xs text-muted-foreground">Dashed boxes show each collection's extent.</p>
            </div>

            <div class="lg:order-1 flex flex-col gap-3">
                <p v-if="collections.length === 0" class="text-muted-foreground">This dataset has no feature collections.</p>
                <div
                    v-for="(c, index) in collections"
                    :id="`collection-${c.id}`"
                    :key="c.id"
                    :class="`rounded-lg border p-4 flex flex-col gap-2 transition-colors ${selectedId === c.id ? 'border-primary bg-primary/5' : ''}`"
                    @mouseenter="selectedId = c.id"
                >
                    <div class="flex flex-row items-start gap-3">
                        <span class="mt-1.5 size-3 shrink-0 rounded-sm border-2" :style="{ borderColor: colour(index) }" aria-hidden="true" />
                        <div class="flex flex-col gap-1 min-w-0">
                            <NuxtLink :to="collectionPaths(c.id).items" class="text-lg text-link hover:underline">{{ c.title || c.id }}</NuxtLink>
                            <code class="text-xs text-muted-foreground break-all">{{ c.id }}</code>
                            <p v-if="c.description" class="text-sm">{{ c.description }}</p>
                            <p v-if="formatBbox(c)" class="text-xs text-muted-foreground">Extent: {{ formatBbox(c) }}</p>
                        </div>
                    </div>
                    <div class="flex flex-row flex-wrap items-center gap-2 pl-6">
                        <Button size="sm" as-child>
                            <NuxtLink :to="collectionPaths(c.id).items">Browse items</NuxtLink>
                        </Button>
                        <Button size="sm" variant="outline" as-child>
                            <NuxtLink :to="collectionPaths(c.id).collection!">Details</NuxtLink>
                        </Button>
                        <a :href="withQuery(joinUrl(apiEndpoint, collectionPaths(c.id).collection!), { _mediatype: 'application/json' })" target="_blank" rel="noopener noreferrer" class="text-sm text-link hover:underline inline-flex items-center gap-1">
                            API <ExternalLink class="size-3" />
                        </a>
                    </div>
                </div>
            </div>
        </div>
    </FeaturesPageLayout>
</template>
