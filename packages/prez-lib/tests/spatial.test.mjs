import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import {
    RDFStore,
    parseWkt,
    wktToGeoJSON,
    geometryBbox,
    bboxUnion,
    featuresBbox,
    normaliseBbox,
    bboxToFeature,
    getNodeGeometries,
    GEO_PREDICATES,
    getFeatureId,
    getFeatureLabel,
    pickPropertyColumns,
    propertyValueToString,
    propertyLocalName,
    expandPropertyKey,
    shortIri,
    isIri,
} from "../dist/prez-lib.js";

const fixturesDir = join(dirname(fileURLToPath(import.meta.url)), "fixtures");
const readJson = name => JSON.parse(readFileSync(join(fixturesDir, name), "utf8"));

/* ---------------------------------------------------------------- WKT -> GeoJSON */

test("WKT: parses a point", () => {
    assert.deepEqual(wktToGeoJSON("POINT (-3.2 55.9)"), { type: "Point", coordinates: [-3.2, 55.9] });
});

test("WKT: is case-insensitive and tolerates spacing", () => {
    assert.deepEqual(wktToGeoJSON("  point(1 2)  "), { type: "Point", coordinates: [1, 2] });
    assert.deepEqual(wktToGeoJSON("LineString(1 2,3 4)"), { type: "LineString", coordinates: [[1, 2], [3, 4]] });
});

test("WKT: parses numbers with signs, decimals and exponents", () => {
    assert.deepEqual(wktToGeoJSON("POINT (-1.5e1 +.5)"), { type: "Point", coordinates: [-15, 0.5] });
});

test("WKT: parses a polygon with a hole", () => {
    const g = wktToGeoJSON("POLYGON ((0 0, 10 0, 10 10, 0 10, 0 0), (2 2, 3 2, 3 3, 2 2))");
    assert.equal(g.type, "Polygon");
    assert.equal(g.coordinates.length, 2);
    assert.deepEqual(g.coordinates[1], [[2, 2], [3, 2], [3, 3], [2, 2]]);
});

test("WKT: parses both MULTIPOINT forms", () => {
    const expected = { type: "MultiPoint", coordinates: [[1, 2], [3, 4]] };
    assert.deepEqual(wktToGeoJSON("MULTIPOINT ((1 2), (3 4))"), expected);
    assert.deepEqual(wktToGeoJSON("MULTIPOINT (1 2, 3 4)"), expected);
});

test("WKT: parses multi lines and multi polygons", () => {
    assert.deepEqual(wktToGeoJSON("MULTILINESTRING ((1 2, 3 4), (5 6, 7 8))"), {
        type: "MultiLineString", coordinates: [[[1, 2], [3, 4]], [[5, 6], [7, 8]]],
    });
    const mp = wktToGeoJSON("MULTIPOLYGON (((0 0, 1 0, 1 1, 0 0)), ((5 5, 6 5, 6 6, 5 5), (5.2 5.2, 5.4 5.2, 5.4 5.4, 5.2 5.2)))");
    assert.equal(mp.type, "MultiPolygon");
    assert.equal(mp.coordinates.length, 2);
    assert.equal(mp.coordinates[1].length, 2);
});

test("WKT: parses a geometry collection and skips EMPTY members", () => {
    assert.deepEqual(wktToGeoJSON("GEOMETRYCOLLECTION (POINT (1 2), LINESTRING EMPTY, LINESTRING (3 4, 5 6))"), {
        type: "GeometryCollection",
        geometries: [
            { type: "Point", coordinates: [1, 2] },
            { type: "LineString", coordinates: [[3, 4], [5, 6]] },
        ],
    });
});

test("WKT: keeps Z and drops M", () => {
    assert.deepEqual(wktToGeoJSON("POINT Z (1 2 3)"), { type: "Point", coordinates: [1, 2, 3] });
    assert.deepEqual(wktToGeoJSON("POINTZ (1 2 3)"), { type: "Point", coordinates: [1, 2, 3] });
    assert.deepEqual(wktToGeoJSON("POINT M (1 2 9)"), { type: "Point", coordinates: [1, 2] });
    assert.deepEqual(wktToGeoJSON("POINT ZM (1 2 3 9)"), { type: "Point", coordinates: [1, 2, 3] });
    assert.deepEqual(wktToGeoJSON("POINT (1 2 3 9)"), { type: "Point", coordinates: [1, 2, 3] });
});

test("WKT: EMPTY gives no geometry and no error", () => {
    assert.deepEqual(parseWkt("POINT EMPTY"), { geometry: null, empty: true });
    assert.equal(wktToGeoJSON("POLYGON EMPTY"), null);
});

test("WKT: CRS84 IRI prefix is read and coordinates are unchanged", () => {
    const r = parseWkt("<http://www.opengis.net/def/crs/OGC/1.3/CRS84> POINT (-3.2 55.9)");
    assert.equal(r.crs, "http://www.opengis.net/def/crs/OGC/1.3/CRS84");
    assert.deepEqual(r.geometry, { type: "Point", coordinates: [-3.2, 55.9] });
    assert.equal(r.error, undefined);
});

test("WKT: EPSG:4326 IRI swaps lat/lon to lon/lat", () => {
    assert.deepEqual(wktToGeoJSON("<http://www.opengis.net/def/crs/EPSG/0/4326> POINT (55.9 -3.2)"), {
        type: "Point", coordinates: [-3.2, 55.9],
    });
    const poly = wktToGeoJSON("<http://www.opengis.net/def/crs/EPSG/0/4326> POLYGON ((50 -8, 50 1, 60 1, 50 -8))");
    assert.deepEqual(poly.coordinates[0][1], [1, 50]);
});

test("WKT: other CRSs are reported, not drawn in the wrong place", () => {
    const r = parseWkt("<http://www.opengis.net/def/crs/EPSG/0/27700> POINT (400000 500000)");
    assert.equal(r.geometry, null);
    assert.equal(r.crs, "http://www.opengis.net/def/crs/EPSG/0/27700");
    assert.match(r.error, /Unsupported CRS/);
});

test("WKT: EWKT SRID=4326 is treated as lon/lat, other SRIDs are unsupported", () => {
    assert.deepEqual(wktToGeoJSON("SRID=4326;POINT (-3.2 55.9)"), { type: "Point", coordinates: [-3.2, 55.9] });
    assert.match(parseWkt("SRID=27700;POINT (1 2)").error, /Unsupported CRS EPSG:27700/);
});

test("WKT: invalid input returns an error instead of throwing", () => {
    for (const bad of ["", "POINT", "POINT (1)", "POINT (1 2", "CIRCLE (1 2)", "POINT (1 2) trailing", "POLYGON ((0 0, 1 1)", "POINT (a b)"]) {
        const r = parseWkt(bad);
        assert.equal(r.geometry, null, bad);
        assert.ok(r.error, `expected an error for "${bad}"`);
    }
    assert.equal(wktToGeoJSON(undefined), null);
});

/* ---------------------------------------------------------------- bounding boxes */

test("bbox: of a geometry, a union and features", () => {
    assert.deepEqual(geometryBbox({ type: "LineString", coordinates: [[1, 5], [-2, 3], [4, -1]] }), [-2, -1, 4, 5]);
    assert.equal(geometryBbox(null), null);
    assert.equal(geometryBbox({ type: "GeometryCollection", geometries: [] }), null);
    assert.deepEqual(bboxUnion([[0, 0, 1, 1], null, [-1, 0.5, 0.5, 2]]), [-1, 0, 1, 2]);
    assert.equal(bboxUnion([]), null);
    const page = readJson("ogc-items-page.json");
    const b = featuresBbox(page.features);
    assert.equal(b.length, 4);
    assert.ok(b[0] < b[2] && b[1] < b[3]);
});

test("bbox: normalises OGC extent boxes", () => {
    assert.deepEqual(normaliseBbox([-8, 49, 1, 60]), [-8, 49, 1, 60]);
    assert.deepEqual(normaliseBbox([-8, 49, 0, 1, 60, 100]), [-8, 49, 1, 60]);
    assert.deepEqual(normaliseBbox([170, -10, -170, 10]), [170, -10, 190, 10]);
    assert.equal(normaliseBbox([1, 2, 3]), null);
    assert.equal(normaliseBbox([0, 10, 1, 5]), null);
    assert.equal(normaliseBbox(["a", 1, 2, 3]), null);
    assert.equal(normaliseBbox(undefined), null);
});

test("bbox: converts to a closed polygon feature", () => {
    const f = bboxToFeature([0, 1, 2, 3], "c1", { title: "C1" });
    assert.equal(f.id, "c1");
    assert.deepEqual(f.geometry.coordinates[0], [[0, 1], [2, 1], [2, 3], [0, 3], [0, 1]]);
    assert.deepEqual(f.properties, { title: "C1" });
});

test("bbox: the collections fixture extents are valid", () => {
    const { collections } = readJson("ogc-collections.json");
    for (const c of collections) {
        assert.ok(normaliseBbox(c.extent.spatial.bbox[0]), c.id);
    }
});

/* ---------------------------------------------------------------- RDF geometries */

test("geometries: reads geo:asWKT via hasBoundingBox, hasGeometry and hasCentroid", () => {
    const store = new RDFStore();
    store.load(readFileSync(join(fixturesDir, "dataset-geometry.ttl"), "utf8"));
    const item = store.getItem();

    const geoms = getNodeGeometries(item, store);
    const byPredicate = p => geoms.filter(g => g.predicate === p);

    const bbox = byPredicate(GEO_PREDICATES.hasBoundingBox);
    assert.equal(bbox.length, 1);
    assert.equal(bbox[0].geometry.type, "Polygon");
    assert.deepEqual(geometryBbox(bbox[0].geometry), [-8.64837, 49.863814, 1.767563, 60.860981]);

    const named = byPredicate(GEO_PREDICATES.hasGeometry);
    assert.equal(named.length, 2);
    assert.deepEqual(named.find(g => g.geometry).geometry, { type: "LineString", coordinates: [[-3, 55], [-2, 56]] });
    assert.match(named.find(g => !g.geometry).error, /Unsupported CRS/);

    const centroid = byPredicate(GEO_PREDICATES.hasCentroid);
    assert.deepEqual(centroid[0].geometry, { type: "Point", coordinates: [-3.4, 54.5] });
});

test("geometries: named geometry nodes need the store", () => {
    const store = new RDFStore();
    store.load(readFileSync(join(fixturesDir, "dataset-geometry.ttl"), "utf8"));
    const item = store.getItem();
    const preds = getNodeGeometries(item).map(g => g.predicate);
    assert.ok(!preds.includes(GEO_PREDICATES.hasGeometry));
    assert.ok(preds.includes(GEO_PREDICATES.hasBoundingBox));
});

test("geometries: a node without geometry gives an empty list", () => {
    assert.deepEqual(getNodeGeometries({ termType: "NamedNode", value: "https://example.com/x", properties: {} }), []);
    assert.deepEqual(getNodeGeometries({ termType: "NamedNode", value: "https://example.com/x" }), []);
});

/* ---------------------------------------------------------------- feature helpers */

test("features: IDs fall back to properties.id then position", () => {
    assert.equal(getFeatureId({ type: "Feature", id: "a:1", geometry: null, properties: {} }, 0), "a:1");
    assert.equal(getFeatureId({ type: "Feature", id: 0, geometry: null, properties: {} }, 5), 0);
    assert.equal(getFeatureId({ type: "Feature", geometry: null, properties: { id: "p1" } }, 0), "p1");
    assert.equal(getFeatureId({ type: "Feature", geometry: null, properties: null }, 2), "#3");
});

test("features: labels come from prefLabel, label, title or name by local name", () => {
    const f = props => ({ type: "Feature", geometry: null, properties: props });
    assert.equal(getFeatureLabel(f({ "rdfschema:label": "A label", "core:prefLabel": { value: "Pref", language: "en" } })), "Pref");
    assert.equal(getFeatureLabel(f({ "dcterms:title": ["First", "Second"] })), "First, Second");
    assert.equal(getFeatureLabel(f({ "https://schema.org/name": "Schema name" })), "Schema name");
    assert.equal(getFeatureLabel(f({ "terms:description": "no label" })), undefined);
    assert.equal(getFeatureLabel(f(null)), undefined);
});

test("features: property values become display strings", () => {
    assert.equal(propertyValueToString("x"), "x");
    assert.equal(propertyValueToString(3), "3");
    assert.equal(propertyValueToString({ datatype: "x", value: "v" }), "v");
    assert.equal(propertyValueToString({ "@value": "v2" }), "v2");
    assert.equal(propertyValueToString({ "@id": "https://example.com/a" }), "https://example.com/a");
    assert.equal(propertyValueToString(["a", { value: "b" }]), "a, b");
    assert.equal(propertyValueToString(null), "");
});

test("features: picks useful columns for faults (skips GML, ids, constants and bookkeeping)", () => {
    const page = readJson("ogc-items-page.json");
    const cols = pickPropertyColumns(page.features);
    assert.ok(cols.includes("terms:description"), cols.join());
    for (const skipped of ["@context", "rdf:type", "rdf:subject", "spatial:hasPointLocation", "terms:identifier", "rdfschema:isDefinedBy", "core:inScheme"]) {
        assert.ok(!cols.includes(skipped), `${skipped} should be skipped`);
    }
});

test("features: a bedrock unit polygon (map code and colour columns, GML skipped, small bbox)", () => {
    const page = readJson("ogc-units-page.json");
    const cols = pickPropertyColumns(page.features);
    assert.deepEqual(cols.slice(0, 2), ["bgs625k:hasColourRGB", "bgs625k:hasMapCode"]);
    for (const skipped of ["@context", "rdf:type", "rdf:subject", "spatial:hasPointLocation", "terms:identifier"]) {
        assert.ok(!cols.includes(skipped), `${skipped} should be skipped`);
    }
    assert.equal(getFeatureId(page.features[0], 0), "unit:bgsn_digmap20111213000012743_625k");
    const [minX, minY, maxX, maxY] = featuresBbox(page.features);
    assert.ok(minX < maxX && minY < maxY);
    // a few hundred metres across: too small to see at country scale, which is why MapView draws such shapes as dots
    assert.ok(maxX - minX < 0.01 && maxY - minY < 0.01);
});

test("features: prefers plain values over IRIs and respects the maximum", () => {
    const f = (i, extra = {}) => ({
        type: "Feature", id: `u:feature-${i}`, geometry: null,
        properties: { "ex:lexicon": `https://example.com/lex/${i}`, "ex:code": `C${i}`, "ex:rgb": `${i},0,0`, "ex:rank": `https://example.com/rank/${i % 2}`, ...extra },
    });
    const features = [f(1), f(2), f(3)];
    assert.deepEqual(pickPropertyColumns(features, 3), ["ex:code", "ex:rgb", "ex:lexicon"]);
    assert.deepEqual(pickPropertyColumns(features, 1), ["ex:code"]);
    // a single feature can't have "constant" columns, so its values are all kept
    assert.equal(pickPropertyColumns([f(1)], 10).length, 4);
});

test("features: key helpers", () => {
    assert.equal(propertyLocalName("skos:prefLabel"), "prefLabel");
    assert.equal(propertyLocalName("http://www.w3.org/2000/01/rdf-schema#label"), "label");
    assert.equal(propertyLocalName("plain"), "plain");
    assert.equal(expandPropertyKey("terms:description", { terms: "http://purl.org/dc/terms/" }), "http://purl.org/dc/terms/description");
    assert.equal(expandPropertyKey("name", { "@vocab": "https://schema.org/" }), "https://schema.org/name");
    assert.equal(expandPropertyKey("x:y", {}), "x:y");
    assert.equal(expandPropertyKey("x:y", undefined), "x:y");
    assert.equal(shortIri("http://data.bgs.ac.uk/id/Lexicon/NamedRockUnit/UISD"), "UISD");
    assert.equal(shortIri("http://www.w3.org/2004/02/skos/core#Concept"), "Concept");
    assert.ok(isIri("http://example.com/a"));
    assert.ok(!isIri("84,201,84"));
});
