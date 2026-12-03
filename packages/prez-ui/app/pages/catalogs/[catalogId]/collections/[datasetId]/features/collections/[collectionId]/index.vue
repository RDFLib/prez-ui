<script lang="ts" setup>
/** One feature collection's metadata and extent */
import { ExternalLink } from "lucide-vue-next";
import { bboxToFeature, getCollectionBbox, getFeatureCollection, joinUrl, withQuery } from "prez-lib";

const apiEndpoint = useGetPrezAPIEndpoint();
const { params, paths } = useFeaturesRoute();

const { data, status, error } = useFeaturesResource(
    computed(() => paths.value.collection ? joinUrl(apiEndpoint, paths.value.collection) : null),
    () => getFeatureCollection(apiEndpoint, paths.value.collection!),
);

const title = computed(() => data.value?.title || params.value.collectionId || "");
const breadcrumb = useFeaturesBreadcrumb(computed(() => [
    { label: "collections", segment: "collections", url: paths.value.collections },
    { label: title.value, segment: params.value.collectionId, url: paths.value.collection },
]));

const bbox = computed(() => data.value ? getCollectionBbox(data.value) : null);
const extent = computed(() => bbox.value ? [bboxToFeature(bbox.value, "extent", { title: "Extent" })] : []);
const apiUrl = computed(() => withQuery(joinUrl(apiEndpoint, paths.value.collection!), { _mediatype: "application/json" }));
</script>

<template>
    <FeaturesPageLayout :breadcrumb="breadcrumb" :title="title">
        <Message v-if="error" severity="error" :text="error" />
        <Loading v-else-if="status === 'pending'" variant="item" />
        <div v-else-if="data" class="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div class="flex flex-col gap-4">
                <div class="flex flex-row items-center gap-2">
                    <Badge variant="secondary" class="rounded-md">ID</Badge><code class="text-sm break-all">{{ data.id }}</code>
                </div>
                <p v-if="data.description">{{ data.description }}</p>
                <dl class="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
                    <template v-if="data.itemType">
                        <dt class="font-medium">Item type</dt><dd>{{ data.itemType }}</dd>
                    </template>
                    <template v-if="bbox">
                        <dt class="font-medium">Extent</dt><dd>{{ bbox.map(n => n.toFixed(4)).join(", ") }}</dd>
                    </template>
                    <template v-if="data.crs?.length">
                        <dt class="font-medium">CRS</dt>
                        <dd><div v-for="crs in data.crs" :key="crs" class="break-all">{{ crs }}</div></dd>
                    </template>
                </dl>
                <div class="flex flex-row flex-wrap items-center gap-3">
                    <Button as-child>
                        <NuxtLink :to="paths.items!">Browse items</NuxtLink>
                    </Button>
                    <a :href="apiUrl" target="_blank" rel="noopener noreferrer" class="text-sm text-link hover:underline inline-flex items-center gap-1">
                        API (JSON) <ExternalLink class="size-3" />
                    </a>
                </div>
            </div>
            <MapView v-if="extent.length" :features="extent" :bbox="bbox" height="360px" aria-label="Map of the collection's extent" />
        </div>
    </FeaturesPageLayout>
</template>
