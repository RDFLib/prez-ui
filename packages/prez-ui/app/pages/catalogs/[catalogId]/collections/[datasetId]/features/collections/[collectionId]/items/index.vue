<script lang="ts" setup>
/**
 * A collection's features: a map and a table, loaded a page at a time.
 *
 * The bbox, filter, filter-lang and datetime query parameters of this page are passed on to the API.
 */
import { ExternalLink, Loader2 } from "lucide-vue-next";
import {
    buildFeatureItemsUrl,
    getCollectionBbox,
    getFeatureCollection,
    getFeaturesPaths,
    joinUrl,
    pickPropertyColumns,
    type FeatureItemsQuery,
} from "prez-lib";

const route = useRoute();
const apiEndpoint = useGetPrezAPIEndpoint();
const spatial = useSpatialConfig();
const { params, paths } = useFeaturesRoute();

const collection = useFeaturesResource(
    computed(() => paths.value.collection ? joinUrl(apiEndpoint, paths.value.collection) : null),
    () => getFeatureCollection(apiEndpoint, paths.value.collection!),
);
const collectionTitle = computed(() => collection.data.value?.title || params.value.collectionId || "");
const collectionBbox = computed(() => collection.data.value ? getCollectionBbox(collection.data.value) : null);

const breadcrumb = useFeaturesBreadcrumb(computed(() => [
    { label: "collections", segment: "collections", url: paths.value.collections },
    { label: collectionTitle.value, segment: params.value.collectionId, url: paths.value.collection },
    { label: "items", segment: "items", url: paths.value.items },
]));

const queryParam = (name: string) => {
    const v = route.query[name];
    return (Array.isArray(v) ? v[0] : v)?.toString() || undefined;
};
const query = computed<FeatureItemsQuery>(() => ({
    limit: spatial.pageSize,
    bbox: queryParam("bbox"),
    filter: queryParam("filter"),
    filterLang: queryParam("filter-lang"),
    datetime: queryParam("datetime"),
}));
const firstUrl = computed(() => paths.value.items ? buildFeatureItemsUrl(apiEndpoint, paths.value.items, query.value) : null);
const turtleUrl = computed(() => paths.value.items ? buildFeatureItemsUrl(apiEndpoint, paths.value.items, { ...query.value, mediatype: "text/turtle" }) : null);
const filtered = computed(() => !!(query.value.bbox || query.value.filter || query.value.datetime));

const {
    features, status, error, loadingMore, loadingAll, pagesLoaded, numberMatched, capped, hasMore, loadMore, loadAll, stop,
} = useFeatureItems(firstUrl, { pageSize: spatial.pageSize, maxFeatures: spatial.maxFeatures });

// choose the table columns from the first page and keep them while more pages load
const columns = ref<string[]>([]);
watch(features, list => {
    if (list.length === 0) columns.value = [];
    else if (columns.value.length === 0) columns.value = pickPropertyColumns(list, 3);
});

const selectedId = ref<string | number | null>(null);
watch(firstUrl, () => { selectedId.value = null; });

const realIds = computed(() => new Set(features.value.map(f => f.id).filter(id => id !== undefined && id !== null)));
function featureLink(id: string | number) {
    return realIds.value.has(id) ? getFeaturesPaths({ ...params.value, featureId: String(id) }).feature : undefined;
}

const n = (value: number) => value.toLocaleString();
</script>

<template>
    <FeaturesPageLayout :breadcrumb="breadcrumb" :title="collectionTitle">
        <div class="flex flex-col gap-4">
            <div class="flex flex-row flex-wrap items-center gap-3">
                <span class="text-sm" aria-live="polite">
                    <template v-if="status === 'pending'">Loading features…</template>
                    <template v-else-if="status === 'success'">
                        <strong>{{ n(features.length) }}</strong> {{ features.length === 1 ? 'feature' : 'features' }} loaded<template v-if="numberMatched !== undefined"> of {{ n(numberMatched) }}</template><template v-else-if="hasMore">, more available</template><template v-else-if="!capped && pagesLoaded > 0"> (all)</template>
                    </template>
                </span>
                <template v-if="status === 'success'">
                    <Button size="sm" variant="outline" :disabled="!hasMore || loadingMore || loadingAll" @click="loadMore">
                        Load {{ n(spatial.pageSize) }} more
                    </Button>
                    <Button v-if="!loadingAll" size="sm" variant="outline" :disabled="!hasMore || loadingMore" @click="loadAll">
                        Load all (up to {{ n(spatial.maxFeatures) }})
                    </Button>
                    <Button v-else size="sm" variant="secondary" @click="stop">Stop</Button>
                    <span v-if="loadingMore" class="text-sm text-muted-foreground inline-flex items-center gap-1">
                        <Loader2 class="size-4 animate-spin" /> Loading page {{ pagesLoaded + 1 }}…
                    </span>
                </template>
                <span class="ml-auto flex flex-row gap-3 text-sm">
                    <a v-if="firstUrl" :href="firstUrl" target="_blank" rel="noopener noreferrer" class="text-link hover:underline inline-flex items-center gap-1">GeoJSON <ExternalLink class="size-3" /></a>
                    <a v-if="turtleUrl" :href="turtleUrl" target="_blank" rel="noopener noreferrer" class="text-link hover:underline inline-flex items-center gap-1">Turtle <ExternalLink class="size-3" /></a>
                </span>
            </div>

            <p v-if="filtered" class="text-sm text-muted-foreground">
                Filtered by the page's query parameters.
                <NuxtLink :to="paths.items!" class="text-link hover:underline">Show all features</NuxtLink>
            </p>
            <Message v-if="capped" severity="info" :text="`Showing the first ${n(spatial.maxFeatures)} features, the most this page loads. Use the API links to get the rest.`" />
            <Message v-if="error" severity="error" :text="error" />

            <Loading v-if="status === 'pending'" variant="list" />
            <div v-else-if="status === 'success'" class="grid grid-cols-1 xl:grid-cols-2 gap-6">
                <MapView
                    :features="features"
                    :bbox="collectionBbox"
                    :selected-id="selectedId"
                    height="560px"
                    :aria-label="`Map of ${collectionTitle}`"
                    @feature-click="(id: string | number) => selectedId = id"
                />
                <FeatureTable
                    :features="features"
                    :columns="columns"
                    :selected-id="selectedId"
                    :feature-link="featureLink"
                    max-height="490px"
                    @select="(id: string | number) => selectedId = id"
                />
            </div>
        </div>
    </FeaturesPageLayout>
</template>
