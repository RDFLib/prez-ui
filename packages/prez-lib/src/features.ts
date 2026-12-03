/**
 * OGC API - Features support for Prez's features sub-API, mounted at
 * `/catalogs/{catalogId}/collections/{datasetId}/features`.
 *
 * These endpoints return plain JSON / GeoJSON, so no RDF processing is needed.
 */
import { normaliseBbox, type BBox, type GeoJSONFeature, type GeoJSONFeatureCollection, type OgcLink } from "./spatial";

export const GEOJSON_MEDIATYPE = "application/geo+json";
export const JSON_MEDIATYPE = "application/json";
export const TURTLE_MEDIATYPE = "text/turtle";

/** The OGC API - Features landing page */
export interface OgcLandingPage {
    title?: string;
    description?: string;
    links?: OgcLink[];
    [key: string]: unknown;
}

/** The OGC API conformance declaration */
export interface OgcConformance {
    conformsTo: string[];
}

/** A feature collection's metadata, from `/collections` or `/collections/{collectionId}` */
export interface OgcCollection {
    id: string;
    title?: string;
    description?: string;
    links?: OgcLink[];
    extent?: {
        spatial?: { bbox?: number[][]; crs?: string };
        temporal?: { interval?: (string | null)[][]; trs?: string };
    };
    itemType?: string;
    crs?: string[];
    [key: string]: unknown;
}

/** The response of `/collections` */
export interface OgcCollections {
    collections: OgcCollection[];
    links?: OgcLink[];
}

/** The IDs in a features URL path. IDs are unencoded, e.g. `bgs625k:Fault` */
export type FeaturesPathParams = {
    catalogId: string;
    datasetId: string;
    collectionId?: string;
    featureId?: string;
};

export type FeaturesPageType = "landing" | "conformance" | "collections" | "collection" | "items" | "feature";

export class FeaturesApiError extends Error {
    status?: number;
    constructor(message: string, status?: number) {
        super(message);
        this.name = "FeaturesApiError";
        this.status = status;
    }
}

/* ------------------------------------------------------------------------------------------------
 * Paths & URLs
 * ---------------------------------------------------------------------------------------------- */

/**
 * Encodes an ID for use as one URL path segment.
 *
 * Prez IDs are CURIEs such as `bgs625k:Fault`; the colon (and `@`) are kept as is, as Prez's own links do,
 * while `/`, `?`, `#`, spaces etc. are percent-encoded.
 */
export function encodePathSegment(segment: string): string {
    return encodeURIComponent(segment).replace(/%3A/gi, ":").replace(/%40/g, "@");
}

/** Decodes a path segment, leaving it unchanged if it isn't valid percent-encoding */
function decodePathSegment(segment: string): string {
    try {
        return decodeURIComponent(segment);
    } catch {
        return segment;
    }
}

/** Joins an API base URL (which may have a path, e.g. `https://example.com/api`) and an absolute path */
export function joinUrl(baseUrl: string, path: string): string {
    return baseUrl.replace(/\/+$/, "") + (path.startsWith("/") ? path : "/" + path);
}

/** The object path of a dataset: `/catalogs/{catalogId}/collections/{datasetId}` */
export function getDatasetPath(catalogId: string, datasetId: string): string {
    return `/catalogs/${encodePathSegment(catalogId)}/collections/${encodePathSegment(datasetId)}`;
}

/**
 * The paths of the features pages and API endpoints for a dataset (the UI and API share the same paths).
 * `collection`, `items` and `feature` are only set when their IDs are given.
 */
export function getFeaturesPaths(params: FeaturesPathParams) {
    const dataset = getDatasetPath(params.catalogId, params.datasetId);
    const landing = dataset + "/features";
    const collections = landing + "/collections";
    const collection = params.collectionId !== undefined
        ? collections + "/" + encodePathSegment(params.collectionId) : undefined;
    const items = collection !== undefined ? collection + "/items" : undefined;
    const feature = items !== undefined && params.featureId !== undefined
        ? items + "/" + encodePathSegment(params.featureId) : undefined;
    return { dataset, landing, conformance: landing + "/conformance", collections, collection, items, feature };
}

const FEATURES_PATH_RE = /^\/catalogs\/([^/]+)\/collections\/([^/]+)\/features(?:\/(conformance|collections)(?:\/([^/]+)(?:\/(items)(?:\/([^/]+))?)?)?)?$/;
const DATASET_PATH_RE = /^\/catalogs\/([^/]+)\/collections\/([^/]+)$/;

function cleanPath(path: string): string {
    const p = path.split(/[?#]/)[0]!;
    return p.length > 1 ? p.replace(/\/+$/, "") : p;
}

/**
 * Matches a path against the features pages, returning the page type and its (decoded) IDs.
 *
 * @example parseFeaturesPath("/catalogs/ex:cat/collections/ex:ds/features/collections/ex:Fault/items")
 *   // { page: "items", catalogId: "ex:cat", datasetId: "ex:ds", collectionId: "ex:Fault" }
 * @returns the match, or null if the path isn't a features page
 */
export function parseFeaturesPath(path: string): (FeaturesPathParams & { page: FeaturesPageType }) | null {
    const m = cleanPath(path).match(FEATURES_PATH_RE);
    if (!m) return null;
    const [, catalogId, datasetId, section, collectionId, items, featureId] = m;
    // "/features/conformance/x" is not a page
    if (section === "conformance" && collectionId !== undefined) return null;
    const result: FeaturesPathParams & { page: FeaturesPageType } = {
        page: "landing",
        catalogId: decodePathSegment(catalogId!),
        datasetId: decodePathSegment(datasetId!),
    };
    if (section === "conformance") {
        result.page = "conformance";
    } else if (section === "collections") {
        result.page = "collections";
        if (collectionId !== undefined) {
            result.collectionId = decodePathSegment(collectionId);
            result.page = "collection";
            if (items) {
                result.page = "items";
                if (featureId !== undefined) {
                    result.featureId = decodePathSegment(featureId);
                    result.page = "feature";
                }
            }
        }
    }
    return result;
}

/**
 * Matches a dataset object path, `/catalogs/{catalogId}/collections/{datasetId}`
 *
 * @returns the decoded IDs, or null if the path doesn't match
 */
export function parseDatasetPath(path: string): { catalogId: string; datasetId: string } | null {
    const m = cleanPath(path).match(DATASET_PATH_RE);
    return m ? { catalogId: decodePathSegment(m[1]!), datasetId: decodePathSegment(m[2]!) } : null;
}

/** Query options for the `/items` endpoint */
export type FeatureItemsQuery = {
    /** page size */
    limit?: number;
    /** 1-based page number (Prez's paging parameter) */
    page?: number;
    /** number of features to skip (alternative to page) */
    offset?: number;
    /** spatial filter, [minX, minY, maxX, maxY] in CRS84, or a comma-separated string */
    bbox?: BBox | number[] | string;
    /** CQL2 filter expression */
    filter?: string;
    /** CQL2 language, e.g. `cql2-text` or `cql2-json` */
    filterLang?: string;
    /** temporal filter */
    datetime?: string;
    /** the media type to ask for, default `application/geo+json` */
    mediatype?: string;
};

/**
 * Builds a URL for a collection's `/items` endpoint.
 *
 * @param baseUrl the Prez API base URL
 * @param itemsPath the items path, from `getFeaturesPaths(...).items`
 * @param query paging, filters and media type
 */
export function buildFeatureItemsUrl(baseUrl: string, itemsPath: string, query: FeatureItemsQuery = {}): string {
    const url = new URL(joinUrl(baseUrl, itemsPath));
    const set = (key: string, value: string | number | undefined) => {
        if (value !== undefined && value !== "") url.searchParams.set(key, String(value));
    };
    set("limit", query.limit);
    set("page", query.page);
    set("offset", query.offset);
    if (query.bbox !== undefined) {
        set("bbox", Array.isArray(query.bbox) ? query.bbox.join(",") : query.bbox);
    }
    set("filter", query.filter);
    set("filter-lang", query.filterLang);
    set("datetime", query.datetime);
    set("_mediatype", query.mediatype ?? GEOJSON_MEDIATYPE);
    return url.toString();
}

/** Adds (or replaces) query parameters on a URL */
export function withQuery(url: string, params: Record<string, string | number | undefined>): string {
    const u = new URL(url);
    Object.entries(params).forEach(([k, v]) => {
        if (v !== undefined) u.searchParams.set(k, String(v));
    });
    return u.toString();
}

/**
 * Resolves a link href from an API response against the API's URL.
 *
 * Relative hrefs are resolved, and an href on the same host as the API but with a different scheme
 * (e.g. an `http://` link from an API served over `https://` behind a proxy) takes the API's scheme,
 * so browsers don't block it as mixed content.
 */
export function resolveApiHref(href: string, apiUrl: string): string {
    let url: URL;
    let api: URL;
    try {
        api = new URL(apiUrl);
        url = new URL(href, api);
    } catch {
        return href;
    }
    if (url.hostname === api.hostname && url.protocol !== api.protocol) {
        url.protocol = api.protocol;
    }
    return url.toString();
}

/** Finds a link by rel, preferring JSON media types */
export function findLink(links: OgcLink[] | undefined, rel: string, preferType?: string): OgcLink | undefined {
    const matches = (links || []).filter(l => l.rel === rel && l.href);
    return (preferType ? matches.find(l => l.type === preferType) : undefined)
        || matches.find(l => l.type && /json/i.test(l.type))
        || matches.find(l => !l.type);
}

/**
 * Works out the URL of the next page of features.
 *
 * Uses the response's `next` link (JSON media type) when there is one. Otherwise, if the page was full
 * (as many features as the limit), asks for the following page by incrementing `offset`, `startindex` or
 * `page` in the request URL, whichever it uses. Returns null when there are no more pages.
 *
 * @param collection the page that was returned
 * @param requestUrl the URL that was requested
 * @param options `limit` if it isn't in the request URL; `loaded`, the total features loaded so far, to stop at `numberMatched`
 */
export function getNextPageUrl(
    collection: Pick<GeoJSONFeatureCollection, "features" | "links" | "numberMatched" | "numberReturned">,
    requestUrl: string,
    options: { limit?: number; loaded?: number } = {},
): string | null {
    const next = findLink(collection.links, "next", GEOJSON_MEDIATYPE);
    if (next) return resolveApiHref(next.href, requestUrl);

    const returned = typeof collection.numberReturned === "number"
        ? collection.numberReturned
        : collection.features?.length ?? 0;
    if (typeof collection.numberMatched === "number" && options.loaded !== undefined && options.loaded >= collection.numberMatched) {
        return null;
    }

    const url = new URL(requestUrl);
    const limit = options.limit ?? Number(url.searchParams.get("limit"));
    if (!limit || returned === 0 || returned < limit) return null;

    if (url.searchParams.has("offset")) {
        url.searchParams.set("offset", String((Number(url.searchParams.get("offset")) || 0) + returned));
    } else if (url.searchParams.has("startindex")) {
        url.searchParams.set("startindex", String((Number(url.searchParams.get("startindex")) || 0) + returned));
    } else {
        url.searchParams.set("page", String((Number(url.searchParams.get("page")) || 1) + 1));
    }
    return url.toString();
}

/** A collection's overall spatial extent, as a 2D bbox */
export function getCollectionBbox(collection: OgcCollection): BBox | null {
    return normaliseBbox(collection.extent?.spatial?.bbox?.[0]);
}

/* ------------------------------------------------------------------------------------------------
 * Fetching
 * ---------------------------------------------------------------------------------------------- */

async function getJson<T>(url: string, accept: string): Promise<T> {
    const r = await fetch(url, { method: "GET", headers: { Accept: accept } });
    if (!r.ok) {
        throw new FeaturesApiError(`Network error - status code ${r.status}: ${r.statusText}`, r.status);
    }
    return await r.json() as T;
}

const ACCEPT_JSON = `${JSON_MEDIATYPE}, ${GEOJSON_MEDIATYPE};q=0.9`;
const ACCEPT_GEOJSON = `${GEOJSON_MEDIATYPE}, ${JSON_MEDIATYPE};q=0.9`;

/**
 * Gets the features landing page.
 *
 * Requested with a trailing slash: Prez redirects `/features` to `/features/`, and behind a TLS-terminating
 * proxy that redirect can point at `http://`, which browsers block on an `https://` page.
 */
export async function getFeaturesLanding(baseUrl: string, landingPath: string): Promise<OgcLandingPage> {
    return getJson<OgcLandingPage>(joinUrl(baseUrl, landingPath).replace(/\/?$/, "/"), ACCEPT_JSON);
}

/** Gets the conformance classes */
export async function getFeaturesConformance(baseUrl: string, conformancePath: string): Promise<OgcConformance> {
    return getJson<OgcConformance>(joinUrl(baseUrl, conformancePath), ACCEPT_JSON);
}

/** Gets the list of feature collections */
export async function getFeatureCollections(baseUrl: string, collectionsPath: string): Promise<OgcCollections> {
    const data = await getJson<OgcCollections>(withQuery(joinUrl(baseUrl, collectionsPath), { _mediatype: JSON_MEDIATYPE }), ACCEPT_JSON);
    return { ...data, collections: Array.isArray(data?.collections) ? data.collections : [] };
}

/** Gets one feature collection's metadata */
export async function getFeatureCollection(baseUrl: string, collectionPath: string): Promise<OgcCollection> {
    return getJson<OgcCollection>(withQuery(joinUrl(baseUrl, collectionPath), { _mediatype: JSON_MEDIATYPE }), ACCEPT_JSON);
}

/** Gets a page of features from a full `/items` URL (see `buildFeatureItemsUrl` and `getNextPageUrl`) */
export async function getFeatureItems(url: string): Promise<GeoJSONFeatureCollection> {
    const data = await getJson<GeoJSONFeatureCollection>(url, ACCEPT_GEOJSON);
    return { ...data, features: Array.isArray(data?.features) ? data.features : [] };
}

/** Gets one feature as GeoJSON */
export async function getFeature(baseUrl: string, featurePath: string): Promise<GeoJSONFeature> {
    return getJson<GeoJSONFeature>(withQuery(joinUrl(baseUrl, featurePath), { _mediatype: GEOJSON_MEDIATYPE }), ACCEPT_GEOJSON);
}

/**
 * Checks whether a dataset has OGC API - Features collections.
 *
 * @returns the collections if the endpoint responds with a valid list, otherwise null
 */
export async function probeFeatureCollections(baseUrl: string, catalogId: string, datasetId: string): Promise<OgcCollections | null> {
    try {
        const data = await getFeatureCollections(baseUrl, getFeaturesPaths({ catalogId, datasetId }).collections);
        return data.collections.length > 0 ? data : null;
    } catch {
        return null;
    }
}
