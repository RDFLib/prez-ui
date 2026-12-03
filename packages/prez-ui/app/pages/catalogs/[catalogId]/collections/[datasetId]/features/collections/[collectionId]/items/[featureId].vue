<script lang="ts" setup>
/** One feature: a map, its properties and links to its RDF and object page */
import { ExternalLink } from "lucide-vue-next";
import {
    getFeature,
    getFeatureCollection,
    getFeatureLabel,
    isIri,
    joinUrl,
    propertyValueToString,
    withQuery,
} from "prez-lib";

const apiEndpoint = useGetPrezAPIEndpoint();
const { params, paths } = useFeaturesRoute();

const collection = useFeaturesResource(
    computed(() => paths.value.collection ? joinUrl(apiEndpoint, paths.value.collection) : null),
    () => getFeatureCollection(apiEndpoint, paths.value.collection!),
);
const { data, status, error } = useFeaturesResource(
    computed(() => paths.value.feature ? joinUrl(apiEndpoint, paths.value.feature) : null),
    () => getFeature(apiEndpoint, paths.value.feature!),
);

const title = computed(() => (data.value && getFeatureLabel(data.value)) || params.value.featureId || "");
const breadcrumb = useFeaturesBreadcrumb(computed(() => [
    { label: "collections", segment: "collections", url: paths.value.collections },
    { label: collection.data.value?.title || params.value.collectionId || "", segment: params.value.collectionId, url: paths.value.collection },
    { label: "items", segment: "items", url: paths.value.items },
    { label: title.value, segment: params.value.featureId, url: paths.value.feature },
]));

const features = computed(() => data.value?.geometry ? [data.value] : []);
const featureUrl = computed(() => paths.value.feature ? joinUrl(apiEndpoint, paths.value.feature) : "");
const turtleUrl = computed(() => featureUrl.value ? withQuery(featureUrl.value, { _mediatype: "text/turtle" }) : "");
const geojsonUrl = computed(() => featureUrl.value ? withQuery(featureUrl.value, { _mediatype: "application/geo+json" }) : "");

/** the feature's RDF subject IRI, from rdf:subject (Prez adds it) */
const subjectIri = computed(() => {
    const props = data.value?.properties || {};
    const key = Object.keys(props).find(k => k === "rdf:subject" || k.endsWith("#subject"));
    const value = key ? propertyValueToString(props[key]) : "";
    return isIri(value) ? value : undefined;
});

// only link to the object page if the Prez API knows the object
const hasObjectPage = ref(false);
watch(subjectIri, async iri => {
    hasObjectPage.value = false;
    if (!iri) return;
    const exists = await probeObjectPage(apiEndpoint, iri);
    if (iri === subjectIri.value) hasObjectPage.value = exists;
}, { immediate: true });
</script>

<template>
    <FeaturesPageLayout :breadcrumb="breadcrumb" :title="title">
        <Message v-if="error" severity="error" :text="error" />
        <Loading v-else-if="status === 'pending'" variant="item" />
        <div v-else-if="data" class="flex flex-col gap-6">
            <div class="flex flex-col gap-2">
                <div class="flex flex-row items-center gap-2">
                    <Badge variant="secondary" class="rounded-md">ID</Badge><code class="text-sm break-all">{{ data.id ?? params.featureId }}</code>
                </div>
                <div v-if="subjectIri" class="flex flex-row items-center gap-2">
                    <Badge variant="secondary" class="rounded-md">IRI</Badge><ItemLink :secondary-to="subjectIri" copy-link>{{ subjectIri }}</ItemLink>
                </div>
            </div>

            <div class="flex flex-row flex-wrap items-center gap-3">
                <Button v-if="subjectIri && hasObjectPage" as-child>
                    <NuxtLink :to="{ path: '/object', query: { uri: subjectIri } }">Object page</NuxtLink>
                </Button>
                <Button variant="outline" as-child>
                    <NuxtLink :to="paths.items!">All {{ collection.data.value?.title || 'items' }}</NuxtLink>
                </Button>
                <a :href="turtleUrl" target="_blank" rel="noopener noreferrer" class="text-sm text-link hover:underline inline-flex items-center gap-1">RDF (Turtle) <ExternalLink class="size-3" /></a>
                <a :href="geojsonUrl" target="_blank" rel="noopener noreferrer" class="text-sm text-link hover:underline inline-flex items-center gap-1">GeoJSON <ExternalLink class="size-3" /></a>
            </div>

            <MapView v-if="features.length" :features="features" height="400px" :aria-label="`Map of ${title}`" />
            <p v-else class="text-sm text-muted-foreground">This feature has no geometry.</p>

            <div>
                <h2 class="text-xl mb-2">Properties</h2>
                <FeaturePropertiesTable :properties="data.properties" />
            </div>
        </div>
    </FeaturesPageLayout>
</template>
