import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import {
    encodePathSegment,
    joinUrl,
    getDatasetPath,
    getFeaturesPaths,
    parseFeaturesPath,
    parseDatasetPath,
    buildFeatureItemsUrl,
    withQuery,
    resolveApiHref,
    findLink,
    getNextPageUrl,
    getCollectionBbox,
    getFeatureCollections,
    getFeatureItems,
    getFeaturesLanding,
    probeFeatureCollections,
    FeaturesApiError,
} from "../dist/prez-lib.js";

const fixturesDir = join(dirname(fileURLToPath(import.meta.url)), "fixtures");
const readJson = name => JSON.parse(readFileSync(join(fixturesDir, name), "utf8"));

const API = "https://api.example.com";
const PARAMS = { catalogId: "ref:BGSVocabularies", datasetId: "ref:625KGeologyMap" };
const BASE = "/catalogs/ref:BGSVocabularies/collections/ref:625KGeologyMap";

/* ---------------------------------------------------------------- CURIE ids in paths */

test("paths: CURIE colons are kept, unsafe characters are encoded", () => {
    assert.equal(encodePathSegment("bgs625k:Fault"), "bgs625k:Fault");
    assert.equal(encodePathSegment("fault:bgsn_digmap20111213000010001_625k"), "fault:bgsn_digmap20111213000010001_625k");
    assert.equal(encodePathSegment("a/b c?d#e"), "a%2Fb%20c%3Fd%23e");
    assert.equal(encodePathSegment("user@host"), "user@host");
    assert.equal(encodePathSegment("100%"), "100%25");
});

test("paths: builds every features path for a dataset", () => {
    const p = getFeaturesPaths({ ...PARAMS, collectionId: "bgs625k:Fault", featureId: "fault:abc" });
    assert.equal(p.dataset, BASE);
    assert.equal(p.landing, `${BASE}/features`);
    assert.equal(p.conformance, `${BASE}/features/conformance`);
    assert.equal(p.collections, `${BASE}/features/collections`);
    assert.equal(p.collection, `${BASE}/features/collections/bgs625k:Fault`);
    assert.equal(p.items, `${BASE}/features/collections/bgs625k:Fault/items`);
    assert.equal(p.feature, `${BASE}/features/collections/bgs625k:Fault/items/fault:abc`);
});

test("paths: optional parts are only set when their ids are given", () => {
    const p = getFeaturesPaths(PARAMS);
    assert.equal(p.collection, undefined);
    assert.equal(p.items, undefined);
    assert.equal(p.feature, undefined);
    const q = getFeaturesPaths({ ...PARAMS, featureId: "x:1" });
    assert.equal(q.feature, undefined, "a feature needs a collection");
    assert.equal(getDatasetPath("a b", "c/d"), "/catalogs/a%20b/collections/c%2Fd");
});

test("paths: parses each features page", () => {
    assert.deepEqual(parseFeaturesPath(`${BASE}/features`), { page: "landing", ...PARAMS });
    assert.deepEqual(parseFeaturesPath(`${BASE}/features/`), { page: "landing", ...PARAMS });
    assert.deepEqual(parseFeaturesPath(`${BASE}/features/conformance`), { page: "conformance", ...PARAMS });
    assert.deepEqual(parseFeaturesPath(`${BASE}/features/collections?x=1`), { page: "collections", ...PARAMS });
    assert.deepEqual(parseFeaturesPath(`${BASE}/features/collections/bgs625k:Fault`), { page: "collection", ...PARAMS, collectionId: "bgs625k:Fault" });
    assert.deepEqual(parseFeaturesPath(`${BASE}/features/collections/bgs625k:Fault/items`), { page: "items", ...PARAMS, collectionId: "bgs625k:Fault" });
    assert.deepEqual(parseFeaturesPath(`${BASE}/features/collections/bgs625k:Fault/items/fault:a%2Fb`), {
        page: "feature", ...PARAMS, collectionId: "bgs625k:Fault", featureId: "fault:a/b",
    });
});

test("paths: round-trips ids with reserved characters", () => {
    const params = { catalogId: "c:1", datasetId: "d:2", collectionId: "col: x/y", featureId: "f?#%" };
    const path = getFeaturesPaths(params).feature;
    assert.deepEqual(parseFeaturesPath(path), { page: "feature", ...params });
});

test("paths: rejects paths that aren't features pages", () => {
    for (const p of [BASE, `${BASE}/items`, `${BASE}/features/other`, `${BASE}/features/conformance/x`,
        `${BASE}/features/collections/a/b`, `${BASE}/features/collections/a/items/b/c`, "/catalogs/a/features"]) {
        assert.equal(parseFeaturesPath(p), null, p);
    }
    assert.equal(parseFeaturesPath(`/catalogs/a/collections/b/features/collections/bad%E0%A4%A`)?.collectionId, "bad%E0%A4%A");
});

test("paths: matches dataset object paths only", () => {
    assert.deepEqual(parseDatasetPath(BASE), PARAMS);
    assert.deepEqual(parseDatasetPath(BASE + "/"), PARAMS);
    assert.equal(parseDatasetPath(BASE + "/items"), null);
    assert.equal(parseDatasetPath("/catalogs/ref:BGSVocabularies"), null);
});

/* ---------------------------------------------------------------- URL building */

test("urls: joins base URLs with and without paths or trailing slashes", () => {
    assert.equal(joinUrl("https://x.org", "/a"), "https://x.org/a");
    assert.equal(joinUrl("https://x.org/", "/a"), "https://x.org/a");
    assert.equal(joinUrl("https://x.org/api/v1/", "a"), "https://x.org/api/v1/a");
});

test("urls: items URL has the limit, page, filters and an encoded media type", () => {
    const items = getFeaturesPaths({ ...PARAMS, collectionId: "bgs625k:Fault" }).items;
    const url = new URL(buildFeatureItemsUrl(API, items, { limit: 500, page: 2, bbox: [-8, 49, 2, 61], filter: "a = 'b'", filterLang: "cql2-text" }));
    assert.equal(url.origin + url.pathname, `${API}${BASE}/features/collections/bgs625k:Fault/items`);
    assert.equal(url.searchParams.get("limit"), "500");
    assert.equal(url.searchParams.get("page"), "2");
    assert.equal(url.searchParams.get("bbox"), "-8,49,2,61");
    assert.equal(url.searchParams.get("filter"), "a = 'b'");
    assert.equal(url.searchParams.get("filter-lang"), "cql2-text");
    assert.equal(url.searchParams.get("_mediatype"), "application/geo+json");
    assert.match(url.search, /_mediatype=application%2Fgeo%2Bjson/, "the + must be encoded, or the server reads a space");
});

test("urls: items URL leaves out unset options", () => {
    const url = buildFeatureItemsUrl(API + "/", "/c/items", { bbox: "1,2,3,4", mediatype: "text/turtle" });
    assert.equal(url, `${API}/c/items?bbox=1%2C2%2C3%2C4&_mediatype=text%2Fturtle`);
});

test("urls: withQuery sets and replaces parameters", () => {
    assert.equal(withQuery(`${API}/a?x=1`, { x: 2, y: "z", skip: undefined }), `${API}/a?x=2&y=z`);
});

test("urls: API links keep the API's scheme on the same host", () => {
    assert.equal(resolveApiHref("http://api.example.com/a?b=1", `${API}/x`), "https://api.example.com/a?b=1");
    assert.equal(resolveApiHref("http://other.example.com/a", `${API}/x`), "http://other.example.com/a");
    assert.equal(resolveApiHref("/a/b", `${API}/x/y`), `${API}/a/b`);
    assert.equal(resolveApiHref("::not a url", "also not"), "::not a url");
});

test("urls: findLink prefers the requested then JSON media types", () => {
    const links = [
        { rel: "next", type: "text/turtle", href: "t" },
        { rel: "next", type: "application/json", href: "j" },
        { rel: "next", type: "application/geo+json", href: "g" },
    ];
    assert.equal(findLink(links, "next", "application/geo+json").href, "g");
    assert.equal(findLink(links, "next").href, "j");
    assert.equal(findLink([{ rel: "next", type: "text/turtle", href: "t" }], "next"), undefined);
    assert.equal(findLink([{ rel: "next", href: "plain" }], "next").href, "plain");
    assert.equal(findLink(undefined, "next"), undefined);
});

/* ---------------------------------------------------------------- paging */

const page = (n, extra = {}) => ({ type: "FeatureCollection", features: Array.from({ length: n }, (_, i) => ({ type: "Feature", id: i })), ...extra });

test("paging: follows a next link when there is one", () => {
    const req = `${API}/i?limit=2&page=1`;
    const next = getNextPageUrl(page(2, { links: [{ rel: "next", type: "application/geo+json", href: "http://api.example.com/i?limit=2&page=2" }] }), req);
    assert.equal(next, `${API}/i?limit=2&page=2`);
});

test("paging: without a next link, a full page asks for the following page", () => {
    // the live Prez server returns no next link on normal item pages
    const fixture = readJson("ogc-items-page.json");
    assert.equal(fixture.links.some(l => l.rel === "next"), false);
    const req = `${API}/i?limit=3&_mediatype=application%2Fgeo%2Bjson`;
    const next = new URL(getNextPageUrl(fixture, req));
    assert.equal(next.searchParams.get("page"), "2");
    assert.equal(next.searchParams.get("limit"), "3");
    assert.equal(next.searchParams.get("_mediatype"), "application/geo+json");
    assert.equal(new URL(getNextPageUrl(page(3), next.toString())).searchParams.get("page"), "3");
});

test("paging: a short or empty page is the last page", () => {
    assert.equal(getNextPageUrl(page(2), `${API}/i?limit=3`), null);
    assert.equal(getNextPageUrl(page(0), `${API}/i?limit=3`), null);
    assert.equal(getNextPageUrl(page(3, { numberReturned: 1 }), `${API}/i?limit=3`), null);
});

test("paging: uses offset or startindex when the request does", () => {
    assert.equal(new URL(getNextPageUrl(page(3), `${API}/i?limit=3&offset=6`)).searchParams.get("offset"), "9");
    assert.equal(new URL(getNextPageUrl(page(3), `${API}/i?limit=3&startindex=0`)).searchParams.get("startindex"), "3");
});

test("paging: stops at numberMatched and needs a limit", () => {
    assert.equal(getNextPageUrl(page(3, { numberMatched: 6 }), `${API}/i?limit=3`, { loaded: 6 }), null);
    assert.ok(getNextPageUrl(page(3, { numberMatched: 7 }), `${API}/i?limit=3`, { loaded: 6 }));
    assert.equal(getNextPageUrl(page(3), `${API}/i`), null, "no limit means we can't tell the page was full");
    assert.ok(getNextPageUrl(page(3), `${API}/i`, { limit: 3 }));
});

test("paging: ignores a next link in a non-JSON format", () => {
    const next = getNextPageUrl(page(2, { links: [{ rel: "next", type: "text/turtle", href: `${API}/turtle` }] }), `${API}/i?limit=2`);
    assert.equal(new URL(next).searchParams.get("page"), "2");
});

test("collections: reads the overall extent", () => {
    const { collections } = readJson("ogc-collections.json");
    assert.deepEqual(getCollectionBbox(collections.find(c => c.id === "bgs625k:Fault")), [-8.097029, 49.967884, 0.781719, 60.836755]);
    assert.equal(getCollectionBbox({ id: "x" }), null);
});

/* ---------------------------------------------------------------- fetching (mocked fetch) */

function mockFetch(handler) {
    const calls = [];
    const original = globalThis.fetch;
    globalThis.fetch = async (url, init) => {
        calls.push({ url: String(url), init });
        return handler(String(url), init);
    };
    return { calls, restore: () => { globalThis.fetch = original; } };
}

const jsonResponse = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

test("fetch: collections are requested as JSON from the API", async () => {
    const m = mockFetch(() => jsonResponse(readJson("ogc-collections.json")));
    try {
        const data = await getFeatureCollections(API, getFeaturesPaths(PARAMS).collections);
        assert.equal(data.collections.length, 3);
        assert.equal(m.calls[0].url, `${API}${BASE}/features/collections?_mediatype=application%2Fjson`);
        assert.match(m.calls[0].init.headers.Accept, /^application\/json/);
    } finally {
        m.restore();
    }
});

test("fetch: the landing page is requested with a trailing slash", async () => {
    const m = mockFetch(() => jsonResponse({ title: "OGC API - Features" }));
    try {
        await getFeaturesLanding(API, getFeaturesPaths(PARAMS).landing);
        assert.equal(m.calls[0].url, `${API}${BASE}/features/`);
    } finally {
        m.restore();
    }
});

test("fetch: errors carry the HTTP status", async () => {
    const m = mockFetch(() => new Response("nope", { status: 404, statusText: "Not Found" }));
    try {
        await assert.rejects(getFeatureItems(`${API}/x`), err => err instanceof FeaturesApiError && err.status === 404);
    } finally {
        m.restore();
    }
});

test("fetch: the dataset probe returns null on errors, HTML or no collections", async () => {
    for (const handler of [
        () => new Response("not found", { status: 404 }),
        () => new Response("<html></html>", { status: 200, headers: { "content-type": "text/html" } }),
        () => jsonResponse({ collections: [] }),
        () => { throw new TypeError("network down"); },
    ]) {
        const m = mockFetch(handler);
        try {
            assert.equal(await probeFeatureCollections(API, PARAMS.catalogId, PARAMS.datasetId), null);
        } finally {
            m.restore();
        }
    }
    const m = mockFetch(() => jsonResponse(readJson("ogc-collections.json")));
    try {
        const data = await probeFeatureCollections(API, PARAMS.catalogId, PARAMS.datasetId);
        assert.equal(data.collections.length, 3);
    } finally {
        m.restore();
    }
});
