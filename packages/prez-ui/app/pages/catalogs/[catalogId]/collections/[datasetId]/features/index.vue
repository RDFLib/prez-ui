<script lang="ts" setup>
/** OGC API - Features landing page for a dataset */
import { ExternalLink } from "lucide-vue-next";
import { findLink, getFeaturesConformance, getFeaturesLanding, joinUrl, resolveApiHref } from "prez-lib";

const apiEndpoint = useGetPrezAPIEndpoint();
const { paths } = useFeaturesRoute();

const landing = useFeaturesResource(
    computed(() => joinUrl(apiEndpoint, paths.value.landing) + "/"),
    () => getFeaturesLanding(apiEndpoint, paths.value.landing),
);
const conformance = useFeaturesResource(
    computed(() => joinUrl(apiEndpoint, paths.value.conformance)),
    () => getFeaturesConformance(apiEndpoint, paths.value.conformance),
);

const breadcrumb = useFeaturesBreadcrumb(computed(() => []));

const apiLinks = computed(() => {
    const links = landing.data.value?.links;
    const href = (rel: string, type?: string) => {
        const link = findLink(links, rel, type) || links?.find(l => l.rel === rel);
        return link ? resolveApiHref(link.href, apiEndpoint) : undefined;
    };
    return [
        { label: "API documentation", href: href("service-doc", "text/html") },
        { label: "OpenAPI definition", href: href("service-desc") },
        { label: "Landing page (JSON)", href: joinUrl(apiEndpoint, paths.value.landing) + "/" },
    ].filter(l => l.href);
});
</script>

<template>
    <FeaturesPageLayout :breadcrumb="breadcrumb" :title="landing.data.value?.title || 'Features'">
        <Message v-if="landing.error.value" severity="error" :text="landing.error.value" />
        <Loading v-else-if="landing.status.value === 'pending'" variant="item" />
        <div v-else-if="landing.data.value" class="flex flex-col gap-6">
            <p v-if="landing.data.value.description">{{ landing.data.value.description }}</p>
            <div>
                <Button as-child>
                    <NuxtLink :to="paths.collections">Feature collections</NuxtLink>
                </Button>
            </div>
            <div class="flex flex-row flex-wrap gap-x-6 gap-y-2 text-sm">
                <a v-for="link in apiLinks" :key="link.label" :href="link.href" target="_blank" rel="noopener noreferrer" class="text-link hover:underline inline-flex items-center gap-1">
                    {{ link.label }} <ExternalLink class="size-3" />
                </a>
            </div>
            <details v-if="conformance.data.value?.conformsTo?.length" class="text-sm">
                <summary class="cursor-pointer font-medium">Conformance classes ({{ conformance.data.value.conformsTo.length }})</summary>
                <ul class="mt-2 ml-4 list-disc space-y-1 break-all">
                    <li v-for="c in conformance.data.value.conformsTo" :key="c">{{ c }}</li>
                </ul>
            </details>
        </div>
    </FeaturesPageLayout>
</template>
