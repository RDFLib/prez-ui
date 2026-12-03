<script lang="ts" setup>
/**
 * For a dcat:Dataset, links to its OGC API - Features pages. The features endpoint is probed first and the
 * link is only shown if it responds with at least one collection.
 */
import { Map as MapIcon } from "lucide-vue-next";
import { getFeaturesPaths, parseDatasetPath, type OgcCollections, type PrezFocusNode } from "prez-lib";

const DCAT_DATASET = "http://www.w3.org/ns/dcat#Dataset";

const props = defineProps<{
    term: PrezFocusNode;
}>();

const route = useRoute();
const apiEndpoint = useGetPrezAPIEndpoint();

const isDataset = computed(() => !!props.term.rdfTypes?.some(t => t.value === DCAT_DATASET));

/** the dataset's /catalogs/{catalogId}/collections/{datasetId} path, from its prez:link or the current page */
const dataset = computed(() => {
    if (!isDataset.value) return null;
    for (const link of props.term.links || []) {
        const match = parseDatasetPath(link.value);
        if (match) return match;
    }
    return parseDatasetPath(route.path);
});

const paths = computed(() => dataset.value ? getFeaturesPaths(dataset.value) : null);
const collections = ref<OgcCollections | null>(null);

watch(dataset, async d => {
    collections.value = null;
    if (!d) return;
    const result = await probeDatasetFeatures(apiEndpoint, d.catalogId, d.datasetId);
    if (d === dataset.value) collections.value = result;
}, { immediate: true });

function itemsPath(collectionId: string) {
    return dataset.value ? getFeaturesPaths({ ...dataset.value, collectionId }).items : undefined;
}
</script>

<template>
    <div v-if="paths && collections" class="dataset-features flex flex-row flex-wrap items-center gap-x-4 gap-y-2">
        <Button as-child>
            <NuxtLink :to="paths.collections">
                <MapIcon class="size-4" />
                Features
            </NuxtLink>
        </Button>
        <span class="text-sm text-muted-foreground">
            {{ collections.collections.length }} feature {{ collections.collections.length === 1 ? 'collection' : 'collections' }}:
            <template v-for="(c, i) in collections.collections" :key="c.id">
                <NuxtLink :to="itemsPath(c.id)" class="text-link hover:underline">{{ c.title || c.id }}</NuxtLink><template v-if="i < collections.collections.length - 1">, </template>
            </template>
        </span>
    </div>
</template>
