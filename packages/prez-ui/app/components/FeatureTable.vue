<script lang="ts" setup>
/**
 * A paged, filterable table of GeoJSON features: id, label and a few property columns.
 * Clicking a row emits `select`; when `selectedId` changes, the table shows and scrolls to that row.
 */
import { ChevronLeft, ChevronRight } from "lucide-vue-next";
import {
    expandPropertyKey,
    getFeatureId,
    getFeatureLabel,
    isIri,
    propertyValueToString,
    shortIri,
    type GeoJSONFeature,
} from "prez-lib";

const props = withDefaults(defineProps<{
    features: GeoJSONFeature[];
    /** property keys to show as columns */
    columns?: string[];
    selectedId?: string | number | null;
    /** builds the feature page link for an id */
    featureLink?: (id: string | number) => string | undefined;
    pageSize?: number;
    /** CSS max height of the scrolling table body */
    maxHeight?: string;
}>(), {
    columns: () => [],
    selectedId: null,
    pageSize: 25,
    maxHeight: "none",
});

const emit = defineEmits<{ (e: "select", id: string | number): void }>();

type Cell = { text: string; title?: string };
type Row = { id: string | number; label: string; cells: Cell[]; search: string };

const filter = ref("");
const page = ref(1);
const scroller = ref<HTMLElement | null>(null);

function toCell(value: unknown): Cell {
    const text = propertyValueToString(value);
    return isIri(text) ? { text: shortIri(text), title: text } : { text, title: text.length > 60 ? text : undefined };
}

const context = computed(() => props.features.find(f => f.properties?.["@context"])?.properties?.["@context"]);

const rows = computed<Row[]>(() => props.features.map((f, i) => {
    const id = getFeatureId(f, i);
    const label = getFeatureLabel(f) || "";
    const cells = props.columns.map(c => toCell(f.properties?.[c]));
    return { id, label, cells, search: [String(id), label, ...cells.map(c => c.title || c.text)].join(" ").toLowerCase() };
}));

const filtered = computed(() => {
    const q = filter.value.trim().toLowerCase();
    return q ? rows.value.filter(r => r.search.includes(q)) : rows.value;
});

const pageCount = computed(() => Math.max(1, Math.ceil(filtered.value.length / props.pageSize)));
const pageRows = computed(() => filtered.value.slice((page.value - 1) * props.pageSize, page.value * props.pageSize));
const firstRow = computed(() => filtered.value.length === 0 ? 0 : (page.value - 1) * props.pageSize + 1);
const lastRow = computed(() => Math.min(page.value * props.pageSize, filtered.value.length));

watch(filter, () => { page.value = 1; });
watch(pageCount, count => { if (page.value > count) page.value = count; });

// show the selected row (e.g. after a feature was clicked on the map)
watch(() => props.selectedId, async id => {
    if (id === null || id === undefined) return;
    let index = filtered.value.findIndex(r => r.id === id);
    if (index < 0 && filter.value) {
        filter.value = "";
        await nextTick();
        index = filtered.value.findIndex(r => r.id === id);
    }
    if (index < 0) return;
    page.value = Math.floor(index / props.pageSize) + 1;
    await nextTick();
    const row = scroller.value?.querySelector<HTMLElement>(`[data-row-index="${index}"]`);
    row?.scrollIntoView({ block: "nearest" });
});

function columnTitle(key: string) {
    const iri = expandPropertyKey(key, context.value);
    return iri !== key ? iri : undefined;
}
</script>

<template>
    <div class="feature-table flex flex-col gap-2">
        <div class="flex flex-row items-center gap-2">
            <Input v-model="filter" type="search" placeholder="Filter loaded features" aria-label="Filter loaded features" class="h-8 max-w-xs" />
            <span class="text-sm text-muted-foreground whitespace-nowrap">
                <template v-if="filter">{{ filtered.length.toLocaleString() }} of {{ rows.length.toLocaleString() }}</template>
                <template v-else>{{ rows.length.toLocaleString() }} loaded</template>
            </span>
        </div>

        <div ref="scroller" class="overflow-auto border rounded-md" :style="{ maxHeight: props.maxHeight }">
            <table class="w-full caption-bottom text-sm">
                <thead class="sticky top-0 bg-background z-[1]">
                    <tr class="border-b">
                        <th class="text-muted-foreground h-9 px-2 text-left align-middle font-medium whitespace-nowrap">ID</th>
                        <th class="text-muted-foreground h-9 px-2 text-left align-middle font-medium whitespace-nowrap">Label</th>
                        <th v-for="col in props.columns" :key="col" :title="columnTitle(col)" class="text-muted-foreground h-9 px-2 text-left align-middle font-medium whitespace-nowrap">{{ col }}</th>
                    </tr>
                </thead>
                <tbody>
                    <tr
                        v-for="(row, i) in pageRows"
                        :key="String(row.id)"
                        :data-row-index="firstRow - 1 + i"
                        :aria-selected="row.id === props.selectedId"
                        tabindex="0"
                        :class="`border-b cursor-pointer transition-colors hover:bg-muted/50 focus-visible:outline-2 focus-visible:outline-ring ${row.id === props.selectedId ? 'bg-primary/15 hover:bg-primary/20' : ''}`"
                        @click="emit('select', row.id)"
                        @keydown.enter.prevent="emit('select', row.id)"
                        @keydown.space.prevent="emit('select', row.id)"
                    >
                        <td class="p-2 align-top min-w-[12rem] max-w-[20rem] [overflow-wrap:anywhere]">
                            <NuxtLink v-if="props.featureLink?.(row.id)" :to="props.featureLink(row.id)!" class="text-link hover:underline" @click.stop>{{ row.id }}</NuxtLink>
                            <span v-else>{{ row.id }}</span>
                        </td>
                        <td class="p-2 align-top min-w-[8rem]">{{ row.label }}</td>
                        <td v-for="(cell, c) in row.cells" :key="c" class="p-2 align-top max-w-[14rem] truncate" :title="cell.title">{{ cell.text }}</td>
                    </tr>
                    <tr v-if="pageRows.length === 0">
                        <td :colspan="2 + props.columns.length" class="p-4 text-center text-muted-foreground">No features{{ filter ? ' match the filter' : '' }}</td>
                    </tr>
                </tbody>
            </table>
        </div>

        <div v-if="filtered.length > props.pageSize" class="flex flex-row items-center justify-between gap-2 text-sm">
            <span class="text-muted-foreground">Rows {{ firstRow.toLocaleString() }}–{{ lastRow.toLocaleString() }} of {{ filtered.length.toLocaleString() }}</span>
            <div class="flex flex-row items-center gap-1">
                <Button variant="outline" size="icon" class="h-8 w-8" :disabled="page <= 1" title="Previous page" aria-label="Previous page" @click="page--">
                    <ChevronLeft class="size-4" />
                </Button>
                <span class="px-2 tabular-nums">{{ page }} / {{ pageCount }}</span>
                <Button variant="outline" size="icon" class="h-8 w-8" :disabled="page >= pageCount" title="Next page" aria-label="Next page" @click="page++">
                    <ChevronRight class="size-4" />
                </Button>
            </div>
        </div>
    </div>
</template>
