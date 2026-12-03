import {
    getItem,
    getFeatureItems,
    getFeaturesPaths,
    getNextPageUrl,
    probeFeatureCollections,
    apiGet,
    type FeaturesPathParams,
    type GeoJSONFeature,
    type OgcCollections,
} from "prez-lib";
import type { ItemBreadcrumbPart } from "prez-components";

type FetchStatus = 'idle' | 'pending' | 'success' | 'error';

const OSM_TILE_URL = "https://tile.openstreetmap.org/{z}/{x}/{y}.png";
const OSM_ATTRIBUTION = '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a> contributors';

/** Reads a number from runtime config, falling back when it is missing or not a positive number */
function positiveNumber(value: unknown, fallback: number): number {
    const n = Number(value);
    return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback;
}

/**
 * The spatial runtime config (NUXT_PUBLIC_ENABLE_SPATIAL, NUXT_PUBLIC_MAP_*), with defaults
 */
export const useSpatialConfig = () => {
    const pub = useRuntimeConfig().public as Record<string, unknown>;
    const enabled = !(pub.enableSpatial === false || String(pub.enableSpatial).toLowerCase() === 'false');
    return {
        enabled,
        tileUrl: (pub.mapTileUrl as string) || OSM_TILE_URL,
        attribution: (pub.mapTileAttribution as string) || OSM_ATTRIBUTION,
        maxZoom: positiveNumber(pub.mapMaxZoom, 19),
        pageSize: positiveNumber(pub.mapFeaturesPageSize, 500),
        maxFeatures: positiveNumber(pub.mapMaxFeatures, 5000),
    };
};

/**
 * The IDs in the current features route (decoded), and the paths built from them
 */
export const useFeaturesRoute = () => {
    const route = useRoute();
    const param = (name: string) => {
        const v = route.params[name];
        return Array.isArray(v) ? v.join('/') : v;
    };
    const params = computed<FeaturesPathParams>(() => ({
        catalogId: param('catalogId') || '',
        datasetId: param('datasetId') || '',
        collectionId: param('collectionId'),
        featureId: param('featureId'),
    }));
    const paths = computed(() => getFeaturesPaths(params.value));
    return { params, paths };
};

/* ------------------------------------------------------------------------------------------------
 * Cached JSON resources (landing page, collections, a feature)
 * ---------------------------------------------------------------------------------------------- */

const CACHE_EXPIRY = 10 * 60 * 1000; // 10 min, as useLib
const resourceCache = new Map<string, { fetchedAt: number; data: unknown }>();

/**
 * Fetches a resource whenever its key changes, caching results for 10 minutes.
 *
 * @param requestedKey a reactive cache key (usually the URL); null means "nothing to fetch"
 * @param fetcher fetches the resource for a key
 */
export const useFeaturesResource = <T>(requestedKey: Ref<string | null>, fetcher: (key: string) => Promise<T>) => {
    // nothing is fetched while the spatial pages are turned off
    const { enabled } = useSpatialConfig();
    const key = computed(() => enabled ? requestedKey.value : null);
    const data = shallowRef<T | undefined>(undefined);
    const status = ref<FetchStatus>('idle');
    const error = ref<string | undefined>(undefined);
    let request = 0;

    const execute = async () => {
        const k = key.value;
        const current = ++request;
        error.value = undefined;
        if (!k) {
            data.value = undefined;
            status.value = 'idle';
            return;
        }
        const cached = resourceCache.get(k);
        if (cached && Date.now() - cached.fetchedAt < CACHE_EXPIRY) {
            data.value = cached.data as T;
            status.value = 'success';
            return;
        }
        status.value = 'pending';
        try {
            const result = await fetcher(k);
            if (current !== request) return;
            resourceCache.set(k, { fetchedAt: Date.now(), data: result });
            data.value = result;
            status.value = 'success';
        } catch (e) {
            if (current !== request) return;
            error.value = (e as Error).message;
            status.value = 'error';
        }
    };

    watch(key, execute, { immediate: true });
    return { data, status, error, execute };
};

/* ------------------------------------------------------------------------------------------------
 * Breadcrumbs
 * ---------------------------------------------------------------------------------------------- */

const datasetParentsCache = new Map<string, Promise<ItemBreadcrumbPart[]>>();

/** Breadcrumb parts for a path, without labels: /a/b -> [{segment: a, url: /a}, {segment: b, url: /a/b}] */
function pathParts(path: string): ItemBreadcrumbPart[] {
    const parts: ItemBreadcrumbPart[] = [];
    let url = '';
    for (const segment of path.split('/').filter(Boolean)) {
        url += '/' + segment;
        let label = segment;
        try { label = decodeURIComponent(segment); } catch { /* keep as is */ }
        parts.push({ label, segment, url });
    }
    return parts;
}

/**
 * The breadcrumb for a features page: the dataset's own breadcrumb (with catalogue and dataset labels from
 * the Prez API), then "Features" and the given trailing parts.
 *
 * @param tail breadcrumb parts after "Features", e.g. collections, the collection title, items...
 */
export const useFeaturesBreadcrumb = (tail: ComputedRef<ItemBreadcrumbPart[]> | Ref<ItemBreadcrumbPart[]>) => {
    const appConfig = useAppConfig();
    const { paths } = useFeaturesRoute();
    const apiEndpoint = useGetPrezAPIEndpoint();
    const { enabled } = useSpatialConfig();
    const datasetParts = ref<ItemBreadcrumbPart[]>(pathParts(paths.value.dataset));

    watch(() => paths.value.dataset, async (datasetPath) => {
        datasetParts.value = pathParts(datasetPath);
        if (!enabled) return;
        const key = apiEndpoint + datasetPath;
        if (!datasetParentsCache.has(key)) {
            datasetParentsCache.set(key, getItem(apiEndpoint, datasetPath).then(item =>
                item.parents.map(p => ({ label: p.label || p.segment, segment: p.segment, url: p.url }))
            ));
        }
        try {
            const parts = await datasetParentsCache.get(key)!;
            if (datasetPath === paths.value.dataset) datasetParts.value = parts;
        } catch {
            // labels are a nice-to-have: keep the unlabelled breadcrumb
            datasetParentsCache.delete(key);
        }
    }, { immediate: true });

    return computed<ItemBreadcrumbPart[]>(() => [
        ...(appConfig.breadcrumbPrepend || []),
        ...datasetParts.value,
        { label: 'features', segment: 'features', url: paths.value.landing },
        ...tail.value,
    ]);
};

/* ------------------------------------------------------------------------------------------------
 * Paged feature loading
 * ---------------------------------------------------------------------------------------------- */

/**
 * Loads a collection's features page by page.
 *
 * Follows `next` links, or asks for the next page when a page comes back full (see getNextPageUrl).
 * Stops at `maxFeatures` so the browser stays usable, skips features already loaded, and stops if a page
 * brings nothing new (a server that ignores the paging parameter would otherwise loop forever).
 *
 * @param requestedUrl the URL of the first page (see buildFeatureItemsUrl); null for nothing
 */
export const useFeatureItems = (requestedUrl: Ref<string | null>, options: { pageSize: number; maxFeatures: number }) => {
    // nothing is fetched while the spatial pages are turned off
    const { enabled } = useSpatialConfig();
    const firstUrl = computed(() => enabled ? requestedUrl.value : null);
    const features = shallowRef<GeoJSONFeature[]>([]);
    const status = ref<FetchStatus>('idle');
    const error = ref<string | undefined>(undefined);
    const loadingMore = ref(false);
    const loadingAll = ref(false);
    const nextUrl = ref<string | null>(null);
    const pagesLoaded = ref(0);
    const numberMatched = ref<number | undefined>(undefined);

    const capped = computed(() => features.value.length >= options.maxFeatures);
    const hasMore = computed(() => !!nextUrl.value && !capped.value);

    let generation = 0;
    let returnedTotal = 0;
    let stopRequested = false;
    const seen = new Set<string | number>();

    async function loadPage(url: string, gen: number) {
        const page = await getFeatureItems(url);
        if (gen !== generation) return;
        returnedTotal += page.features.length;
        const fresh: GeoJSONFeature[] = [];
        for (const f of page.features) {
            if (f.id !== undefined && f.id !== null) {
                if (seen.has(f.id)) continue;
                seen.add(f.id);
            }
            fresh.push(f);
        }
        const room = Math.max(0, options.maxFeatures - features.value.length);
        if (fresh.length > 0 && room > 0) {
            // a new array, so watchers (and the map) see the change; the map only draws the new ones
            features.value = features.value.concat(fresh.slice(0, room));
        }
        pagesLoaded.value++;
        if (typeof page.numberMatched === 'number') numberMatched.value = page.numberMatched;
        nextUrl.value = fresh.length === 0
            ? null
            : getNextPageUrl(page, url, { limit: options.pageSize, loaded: returnedTotal });
    }

    async function reset() {
        generation++;
        const gen = generation;
        stopRequested = true;
        features.value = [];
        seen.clear();
        returnedTotal = 0;
        nextUrl.value = null;
        pagesLoaded.value = 0;
        numberMatched.value = undefined;
        error.value = undefined;
        loadingMore.value = false;
        loadingAll.value = false;
        if (!firstUrl.value) {
            status.value = 'idle';
            return;
        }
        status.value = 'pending';
        try {
            await loadPage(firstUrl.value, gen);
            if (gen === generation) status.value = 'success';
        } catch (e) {
            if (gen !== generation) return;
            error.value = (e as Error).message;
            status.value = 'error';
        }
    }

    /** loads the next page */
    async function loadMore() {
        if (!hasMore.value || loadingMore.value) return;
        const gen = generation;
        loadingMore.value = true;
        error.value = undefined;
        try {
            await loadPage(nextUrl.value!, gen);
        } catch (e) {
            if (gen === generation) error.value = (e as Error).message;
        } finally {
            if (gen === generation) loadingMore.value = false;
        }
    }

    /** loads pages until there are no more, the cap is reached, an error happens or stop() is called */
    async function loadAll() {
        if (loadingAll.value) return;
        const gen = generation;
        stopRequested = false;
        loadingAll.value = true;
        while (gen === generation && hasMore.value && !stopRequested && !error.value) {
            const before = pagesLoaded.value;
            await loadMore();
            // no progress (e.g. another request was already in flight): don't spin
            if (pagesLoaded.value === before) break;
        }
        if (gen === generation) loadingAll.value = false;
    }

    /** stops "load all" after the current page */
    function stop() {
        stopRequested = true;
    }

    watch(firstUrl, reset, { immediate: true });
    // stop loading if the page is left part way through "load all"
    onScopeDispose(() => { generation++; });

    return { features, status, error, loadingMore, loadingAll, nextUrl, pagesLoaded, numberMatched, capped, hasMore, loadMore, loadAll, stop, reload: reset };
};

/* ------------------------------------------------------------------------------------------------
 * Probes
 * ---------------------------------------------------------------------------------------------- */

const datasetProbeCache = new Map<string, Promise<OgcCollections | null>>();

/**
 * Checks (once per session) whether a dataset has OGC API - Features collections.
 */
export const probeDatasetFeatures = (apiEndpoint: string, catalogId: string, datasetId: string) => {
    const key = `${apiEndpoint}|${catalogId}|${datasetId}`;
    if (!datasetProbeCache.has(key)) {
        datasetProbeCache.set(key, probeFeatureCollections(apiEndpoint, catalogId, datasetId));
    }
    return datasetProbeCache.get(key)!;
};

const objectProbeCache = new Map<string, Promise<boolean>>();

/**
 * Checks (once per session) whether the Prez API has an object page for an IRI.
 */
export const probeObjectPage = (apiEndpoint: string, iri: string) => {
    const key = `${apiEndpoint}|${iri}`;
    if (!objectProbeCache.has(key)) {
        objectProbeCache.set(key, apiGet(`${apiEndpoint}/object?uri=${encodeURIComponent(iri)}`).then(() => true, () => false));
    }
    return objectProbeCache.get(key)!;
};
