<script lang="ts" setup>
/**
 * The layout of the OGC API - Features pages: breadcrumb, heading and content, or "Page not found" when
 * NUXT_PUBLIC_ENABLE_SPATIAL is false.
 */
import type { ItemBreadcrumbPart } from "prez-components";

const props = defineProps<{
    breadcrumb: ItemBreadcrumbPart[];
    title?: string;
}>();
const appConfig = useAppConfig();
const spatial = useSpatialConfig();

// ItemBreadcrumb reads its items once, so re-create it when they change
const breadcrumbKey = computed(() => props.breadcrumb
    .map(b => `${b.url}|${typeof b.label === 'string' ? b.label : b.label?.value}`)
    .join(','));
</script>

<template>
    <NuxtLayout v-if="!spatial.enabled" contentonly>
        <template #default>
            <h1 class="text-2xl mt-8">Page not found</h1>
            <p>Sorry, this page does not exist.</p>
            <ItemLink to="/">Go home</ItemLink>
        </template>
    </NuxtLayout>
    <NuxtLayout v-else>
        <template #breadcrumb>
            <slot name="breadcrumb" :breadcrumb="props.breadcrumb">
                <ItemBreadcrumb :key="breadcrumbKey" :custom-items="props.breadcrumb" :name-substitutions="appConfig.nameSubstitutions" />
            </slot>
        </template>
        <template #header-text>
            <slot name="header-text">{{ props.title }}</slot>
        </template>
        <template #default>
            <div class="features-page">
                <slot />
            </div>
        </template>
    </NuxtLayout>
</template>
