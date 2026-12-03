/**
 * Spatial helpers: WKT to GeoJSON conversion, bounding boxes, reading geometries from Prez RDF,
 * and display helpers for OGC API - Features GeoJSON.
 *
 * All geometry is assumed to be lon/lat (OGC CRS84) unless a WKT literal says otherwise.
 */
import type { PrezBlankNode, PrezFocusNode, PrezTerm } from "./types";
import type { RDFStore } from "./store";

/* ------------------------------------------------------------------------------------------------
 * GeoJSON types (RFC 7946) - a minimal local definition so consumers don't need @types/geojson
 * ---------------------------------------------------------------------------------------------- */

export type GeoJSONPosition = number[];

export interface GeoJSONPoint { type: "Point"; coordinates: GeoJSONPosition; }
export interface GeoJSONMultiPoint { type: "MultiPoint"; coordinates: GeoJSONPosition[]; }
export interface GeoJSONLineString { type: "LineString"; coordinates: GeoJSONPosition[]; }
export interface GeoJSONMultiLineString { type: "MultiLineString"; coordinates: GeoJSONPosition[][]; }
export interface GeoJSONPolygon { type: "Polygon"; coordinates: GeoJSONPosition[][]; }
export interface GeoJSONMultiPolygon { type: "MultiPolygon"; coordinates: GeoJSONPosition[][][]; }
export interface GeoJSONGeometryCollection { type: "GeometryCollection"; geometries: GeoJSONGeometry[]; }

export type GeoJSONGeometry =
    | GeoJSONPoint
    | GeoJSONMultiPoint
    | GeoJSONLineString
    | GeoJSONMultiLineString
    | GeoJSONPolygon
    | GeoJSONMultiPolygon
    | GeoJSONGeometryCollection;

/** A link object as used by OGC API responses */
export interface OgcLink {
    href: string;
    rel?: string;
    type?: string;
    title?: string;
    [key: string]: unknown;
}

export interface GeoJSONFeature {
    type: "Feature";
    id?: string | number;
    geometry: GeoJSONGeometry | null;
    properties: Record<string, any> | null;
    links?: OgcLink[];
    [key: string]: unknown;
}

export interface GeoJSONFeatureCollection {
    type: "FeatureCollection";
    features: GeoJSONFeature[];
    links?: OgcLink[];
    numberMatched?: number;
    numberReturned?: number;
    timeStamp?: string;
    [key: string]: unknown;
}

/** A 2D bounding box: [minX, minY, maxX, maxY] (lon/lat for CRS84) */
export type BBox = [number, number, number, number];

/* ------------------------------------------------------------------------------------------------
 * WKT -> GeoJSON
 * ---------------------------------------------------------------------------------------------- */

/** IRIs that mean "lon/lat, WGS84" */
const CRS84_PATTERNS = [
    /^https?:\/\/www\.opengis\.net\/def\/crs\/OGC\/[^/]+\/CRS84$/i,
    /^urn:ogc:def:crs:OGC:[^:]*:CRS84$/i,
];

/** IRIs that mean "lat/lon, WGS84" (EPSG:4326 has latitude first) */
const EPSG4326_PATTERNS = [
    /^https?:\/\/www\.opengis\.net\/def\/crs\/EPSG\/[^/]+\/4326$/i,
    /^urn:ogc:def:crs:EPSG:[^:]*:4326$/i,
];

export const CRS84 = "http://www.opengis.net/def/crs/OGC/1.3/CRS84";

/** The result of parsing a WKT literal */
export type WktParseResult = {
    /** the GeoJSON geometry, or null if the literal was empty, invalid or in an unsupported CRS */
    geometry: GeoJSONGeometry | null;
    /** the CRS IRI given at the start of the literal, if any */
    crs?: string;
    /** true when the literal was a valid EMPTY geometry */
    empty?: boolean;
    /** why the geometry could not be converted */
    error?: string;
};

type Token = { type: "word" | "number" | "(" | ")" | ","; value: string };

const GEOMETRY_TYPES = [
    "POINT", "LINESTRING", "POLYGON", "MULTIPOINT", "MULTILINESTRING", "MULTIPOLYGON", "GEOMETRYCOLLECTION",
] as const;
type WktType = typeof GEOMETRY_TYPES[number];
type Dims = "" | "Z" | "M" | "ZM";

function tokenize(s: string): Token[] {
    const tokens: Token[] = [];
    const re = /\s*(?:([A-Za-z]+)|([-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?)|([(),]))/y;
    let pos = 0;
    while (pos < s.length) {
        if (/^\s*$/.test(s.slice(pos))) break;
        re.lastIndex = pos;
        const m = re.exec(s);
        if (!m) {
            throw new Error(`Unexpected character "${s.slice(pos).trim()[0]}" at position ${pos}`);
        }
        if (m[1] !== undefined) tokens.push({ type: "word", value: m[1].toUpperCase() });
        else if (m[2] !== undefined) tokens.push({ type: "number", value: m[2] });
        else tokens.push({ type: m[3] as "(" | ")" | ",", value: m[3]! });
        pos = re.lastIndex;
    }
    return tokens;
}

class WktParser {
    private i = 0;
    constructor(private tokens: Token[]) {}

    private peek(): Token | undefined { return this.tokens[this.i]; }

    private next(): Token {
        const t = this.tokens[this.i++];
        if (!t) throw new Error("Unexpected end of WKT");
        return t;
    }

    private expect(type: Token["type"]): Token {
        const t = this.next();
        if (t.type !== type) throw new Error(`Expected "${type}" but found "${t.value}"`);
        return t;
    }

    public done(): boolean { return this.i >= this.tokens.length; }

    /** parses a geometry, returning null for EMPTY */
    public geometry(): GeoJSONGeometry | null {
        const word = this.expect("word").value;
        const m = word.match(/^(POINT|LINESTRING|POLYGON|MULTIPOINT|MULTILINESTRING|MULTIPOLYGON|GEOMETRYCOLLECTION)(ZM|Z|M)?$/);
        if (!m) throw new Error(`Unsupported geometry type "${word}"`);
        const type = m[1] as WktType;
        let dims: Dims = (m[2] as Dims) || "";
        const dimWord = this.peek();
        if (!dims && dimWord?.type === "word" && ["Z", "M", "ZM"].includes(dimWord.value)) {
            dims = dimWord.value as Dims;
            this.i++;
        }
        if (this.peek()?.type === "word" && this.peek()!.value === "EMPTY") {
            this.i++;
            return null;
        }
        switch (type) {
            case "POINT": {
                this.expect("(");
                const c = this.position(dims);
                this.expect(")");
                return { type: "Point", coordinates: c };
            }
            case "LINESTRING":
                return { type: "LineString", coordinates: this.positions(dims) };
            case "POLYGON":
                return { type: "Polygon", coordinates: this.rings(dims) };
            case "MULTIPOINT":
                return { type: "MultiPoint", coordinates: this.multiPoint(dims) };
            case "MULTILINESTRING":
                return { type: "MultiLineString", coordinates: this.rings(dims) };
            case "MULTIPOLYGON":
                return { type: "MultiPolygon", coordinates: this.list(() => this.rings(dims)) };
            case "GEOMETRYCOLLECTION": {
                const geometries = this.list(() => this.geometry()).filter((g): g is GeoJSONGeometry => g !== null);
                return { type: "GeometryCollection", geometries };
            }
        }
    }

    /** a comma-separated list in parentheses; items that are EMPTY (when parse returns null) are kept as null */
    private list<T>(item: () => T): T[] {
        this.expect("(");
        const items: T[] = [item()];
        while (this.peek()?.type === ",") {
            this.i++;
            items.push(item());
        }
        this.expect(")");
        return items;
    }

    private position(dims: Dims): GeoJSONPosition {
        const nums: number[] = [];
        while (this.peek()?.type === "number") {
            nums.push(Number(this.next().value));
        }
        if (nums.length < 2 || nums.length > 4) {
            throw new Error(`A coordinate needs 2 to 4 numbers, found ${nums.length}`);
        }
        if (nums.some(n => !Number.isFinite(n))) throw new Error("Coordinate is not a finite number");
        const [x, y] = nums as [number, number];
        // keep Z, drop M
        if (dims === "M") return [x, y];
        if (dims === "ZM" || dims === "Z") return nums.length >= 3 ? [x, y, nums[2]!] : [x, y];
        // no dimension flag: 3 numbers = XYZ, 4 numbers = XYZM
        return nums.length >= 3 ? [x, y, nums[2]!] : [x, y];
    }

    private positions(dims: Dims): GeoJSONPosition[] {
        return this.list(() => this.position(dims));
    }

    private rings(dims: Dims): GeoJSONPosition[][] {
        return this.list(() => this.positions(dims));
    }

    /** MULTIPOINT accepts both ((1 2), (3 4)) and (1 2, 3 4) */
    private multiPoint(dims: Dims): GeoJSONPosition[] {
        return this.list(() => {
            if (this.peek()?.type === "(") {
                this.i++;
                const p = this.position(dims);
                this.expect(")");
                return p;
            }
            return this.position(dims);
        });
    }
}

function mapPositions(geometry: GeoJSONGeometry, fn: (p: GeoJSONPosition) => GeoJSONPosition): GeoJSONGeometry {
    switch (geometry.type) {
        case "Point": return { type: "Point", coordinates: fn(geometry.coordinates) };
        case "MultiPoint": return { type: "MultiPoint", coordinates: geometry.coordinates.map(fn) };
        case "LineString": return { type: "LineString", coordinates: geometry.coordinates.map(fn) };
        case "MultiLineString": return { type: "MultiLineString", coordinates: geometry.coordinates.map(l => l.map(fn)) };
        case "Polygon": return { type: "Polygon", coordinates: geometry.coordinates.map(r => r.map(fn)) };
        case "MultiPolygon": return { type: "MultiPolygon", coordinates: geometry.coordinates.map(p => p.map(r => r.map(fn))) };
        case "GeometryCollection": return { type: "GeometryCollection", geometries: geometry.geometries.map(g => mapPositions(g, fn)) };
    }
}

/**
 * Parses a WKT (or GeoSPARQL wktLiteral) string into GeoJSON.
 *
 * - A leading CRS IRI (`<http://...> POINT (...)`) is read: CRS84 (or no IRI) is used as is,
 *   EPSG:4326 has its axes swapped to lon/lat, and any other CRS is reported as unsupported.
 * - A leading EWKT `SRID=4326;` is treated as lon/lat (the PostGIS convention).
 * - Z values are kept, M values are dropped.
 *
 * @param wkt the WKT string
 * @returns the geometry and any CRS or error found
 */
export function parseWkt(wkt: string): WktParseResult {
    let s = (wkt || "").trim();
    let crs: string | undefined;
    let swapAxes = false;

    const iri = s.match(/^<([^>]*)>\s*/);
    if (iri) {
        crs = iri[1]!.trim();
        s = s.slice(iri[0].length);
        if (EPSG4326_PATTERNS.some(re => re.test(crs!))) {
            swapAxes = true;
        } else if (!CRS84_PATTERNS.some(re => re.test(crs!))) {
            return { geometry: null, crs, error: `Unsupported CRS ${crs}: only CRS84 and EPSG:4326 can be shown on the map` };
        }
    } else {
        const srid = s.match(/^SRID=(\d+);\s*/i);
        if (srid) {
            crs = `EPSG:${srid[1]}`;
            s = s.slice(srid[0].length);
            if (srid[1] !== "4326") {
                return { geometry: null, crs, error: `Unsupported CRS ${crs}: only CRS84 and EPSG:4326 can be shown on the map` };
            }
        }
    }

    if (!s) return { geometry: null, crs, error: "Empty WKT string" };

    try {
        const parser = new WktParser(tokenize(s));
        let geometry = parser.geometry();
        if (!parser.done()) throw new Error("Unexpected text after the geometry");
        if (geometry === null) return crs ? { geometry: null, crs, empty: true } : { geometry: null, empty: true };
        if (swapAxes) {
            geometry = mapPositions(geometry, ([a, b, ...rest]) => [b!, a!, ...rest]);
        }
        return crs ? { geometry, crs } : { geometry };
    } catch (e) {
        return { geometry: null, crs, error: `Invalid WKT: ${(e as Error).message}` };
    }
}

/**
 * Converts a WKT string into a GeoJSON geometry, or null if it can't be converted.
 *
 * @see parseWkt for the details and the reason a conversion failed
 */
export function wktToGeoJSON(wkt: string): GeoJSONGeometry | null {
    return parseWkt(wkt).geometry;
}

/* ------------------------------------------------------------------------------------------------
 * Bounding boxes
 * ---------------------------------------------------------------------------------------------- */

function eachPosition(geometry: GeoJSONGeometry, fn: (p: GeoJSONPosition) => void) {
    switch (geometry.type) {
        case "Point": fn(geometry.coordinates); break;
        case "MultiPoint":
        case "LineString": geometry.coordinates.forEach(fn); break;
        case "MultiLineString":
        case "Polygon": geometry.coordinates.forEach(l => l.forEach(fn)); break;
        case "MultiPolygon": geometry.coordinates.forEach(p => p.forEach(r => r.forEach(fn))); break;
        case "GeometryCollection": geometry.geometries.forEach(g => eachPosition(g, fn)); break;
    }
}

/** The bounding box of a geometry, or null if it has no coordinates */
export function geometryBbox(geometry: GeoJSONGeometry | null | undefined): BBox | null {
    if (!geometry) return null;
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    eachPosition(geometry, p => {
        const [x, y] = p;
        if (typeof x !== "number" || typeof y !== "number") return;
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
    });
    return minX === Infinity ? null : [minX, minY, maxX, maxY];
}

/** The union of a list of bounding boxes, or null if there are none */
export function bboxUnion(bboxes: (BBox | null | undefined)[]): BBox | null {
    const valid = bboxes.filter((b): b is BBox => !!b);
    if (valid.length === 0) return null;
    return [
        Math.min(...valid.map(b => b[0])),
        Math.min(...valid.map(b => b[1])),
        Math.max(...valid.map(b => b[2])),
        Math.max(...valid.map(b => b[3])),
    ];
}

/** The bounding box of a list of features, or null if none have a geometry */
export function featuresBbox(features: GeoJSONFeature[]): BBox | null {
    return bboxUnion(features.map(f => geometryBbox(f.geometry)));
}

/**
 * Normalises an OGC extent bbox into a 2D [minX, minY, maxX, maxY] box.
 *
 * Accepts 4 (2D) or 6 (3D) numbers. A box that crosses the antimeridian (minX > maxX) has 360 added to maxX
 * so it can be drawn as one rectangle.
 *
 * @returns the bbox, or null if it isn't a valid box
 */
export function normaliseBbox(bbox: unknown): BBox | null {
    if (!Array.isArray(bbox)) return null;
    let b: number[];
    if (bbox.length === 4) b = bbox as number[];
    else if (bbox.length === 6) b = [bbox[0], bbox[1], bbox[3], bbox[4]];
    else return null;
    if (!b.every(n => typeof n === "number" && Number.isFinite(n))) return null;
    let [minX, minY, maxX, maxY] = b as BBox;
    if (minY > maxY) return null;
    if (minX > maxX) maxX += 360;
    return [minX, minY, maxX, maxY];
}

/** A polygon covering a bounding box */
export function bboxToPolygon(bbox: BBox): GeoJSONPolygon {
    const [minX, minY, maxX, maxY] = bbox;
    return {
        type: "Polygon",
        coordinates: [[[minX, minY], [maxX, minY], [maxX, maxY], [minX, maxY], [minX, minY]]],
    };
}

/** A feature whose geometry is a bounding box polygon */
export function bboxToFeature(bbox: BBox, id?: string | number, properties: Record<string, any> = {}): GeoJSONFeature {
    return { type: "Feature", ...(id !== undefined ? { id } : {}), geometry: bboxToPolygon(bbox), properties };
}

/* ------------------------------------------------------------------------------------------------
 * Geometries in Prez RDF (GeoSPARQL)
 * ---------------------------------------------------------------------------------------------- */

export const GEO_PREDICATES = {
    asWKT: "http://www.opengis.net/ont/geosparql#asWKT",
    hasGeometry: "http://www.opengis.net/ont/geosparql#hasGeometry",
    hasDefaultGeometry: "http://www.opengis.net/ont/geosparql#hasDefaultGeometry",
    hasBoundingBox: "http://www.opengis.net/ont/geosparql#hasBoundingBox",
    hasCentroid: "http://www.opengis.net/ont/geosparql#hasCentroid",
    wktLiteral: "http://www.opengis.net/ont/geosparql#wktLiteral",
};

/** The geometry predicates read from a focus node, in the order they are shown */
export const GEOMETRY_PREDICATES = [
    GEO_PREDICATES.hasGeometry,
    GEO_PREDICATES.hasDefaultGeometry,
    GEO_PREDICATES.hasBoundingBox,
    GEO_PREDICATES.hasCentroid,
];

/** A geometry read from an RDF node */
export type PrezNodeGeometry = {
    /** the predicate linking the node to the geometry, e.g. geo:hasGeometry, or geo:asWKT when on the node itself */
    predicate: string;
    wkt: string;
} & WktParseResult;

/**
 * Reads the GeoSPARQL WKT geometries of a focus node: `geo:asWKT` on the node itself, and
 * `geo:hasGeometry`, `geo:hasDefaultGeometry`, `geo:hasBoundingBox` and `geo:hasCentroid` followed by `geo:asWKT`.
 *
 * Blank node geometries are read from the node's properties. Named geometry nodes need the store the
 * node came from (`PrezDataItem.store`).
 *
 * @param node the focus node
 * @param store optional store, to read named geometry nodes
 * @returns the geometries found, in predicate order, without duplicates
 */
export function getNodeGeometries(node: PrezFocusNode, store?: Pick<RDFStore, "getObjects">): PrezNodeGeometry[] {
    const results: PrezNodeGeometry[] = [];
    const seen = new Set<string>();
    const add = (predicate: string, wkt: string) => {
        const key = predicate + "\n" + wkt;
        if (!wkt || seen.has(key)) return;
        seen.add(key);
        results.push({ predicate, wkt, ...parseWkt(wkt) });
    };
    const literals = (terms: PrezTerm[] | undefined) =>
        (terms || []).filter(t => t.termType === "Literal").map(t => t.value);

    literals(node.properties?.[GEO_PREDICATES.asWKT]?.objects).forEach(wkt => add(GEO_PREDICATES.asWKT, wkt));

    for (const predicate of GEOMETRY_PREDICATES) {
        for (const obj of node.properties?.[predicate]?.objects || []) {
            if (obj.termType === "BlankNode") {
                literals((obj as PrezBlankNode).properties?.[GEO_PREDICATES.asWKT]?.objects).forEach(wkt => add(predicate, wkt));
            } else if (obj.termType === "NamedNode" && store) {
                store.getObjects(obj.value, GEO_PREDICATES.asWKT)
                    .filter(o => o.termType === "Literal")
                    .forEach(o => add(predicate, o.value));
            }
        }
    }
    return results;
}

/* ------------------------------------------------------------------------------------------------
 * Feature display helpers
 * ---------------------------------------------------------------------------------------------- */

/** Property local names used for a feature's label, in order of preference */
export const FEATURE_LABEL_NAMES = ["prefLabel", "label", "title", "name"];

/** Property keys that are bookkeeping rather than data */
const IGNORED_PROPERTY_KEYS = new Set(["@context", "@id", "@type"]);
const IGNORED_PROPERTY_LOCAL_NAMES = new Set(["subject", "type"]);
const XML_LITERAL = "http://www.w3.org/1999/02/22-rdf-syntax-ns#XMLLiteral";

/** The local name of a property key: the part after the last `:`, `#` or `/` */
export function propertyLocalName(key: string): string {
    const m = key.match(/[^:#/]*$/);
    return m ? m[0] : key;
}

/** An ID for a feature: its `id`, else `properties.id`, else its position */
export function getFeatureId(feature: GeoJSONFeature, index: number): string | number {
    if (feature.id !== undefined && feature.id !== null && feature.id !== "") return feature.id;
    const pid = feature.properties?.id;
    if (typeof pid === "string" || typeof pid === "number") return pid;
    return `#${index + 1}`;
}

/** Reads a single display string from a GeoJSON property value (string, number, `{value}`, `{"@value"}` or an array) */
export function propertyValueToString(value: unknown): string {
    if (value === null || value === undefined) return "";
    if (typeof value === "string") return value;
    if (typeof value === "number" || typeof value === "boolean") return String(value);
    if (Array.isArray(value)) return value.map(propertyValueToString).filter(Boolean).join(", ");
    if (typeof value === "object") {
        const o = value as Record<string, unknown>;
        if ("value" in o) return propertyValueToString(o.value);
        if ("@value" in o) return propertyValueToString(o["@value"]);
        if ("@id" in o) return propertyValueToString(o["@id"]);
        return JSON.stringify(value);
    }
    return String(value);
}

/** True if a value looks like an absolute IRI */
export function isIri(value: string): boolean {
    return /^(https?|urn|mailto):\S+$/i.test(value);
}

/** A short form of an IRI for tables: its last path segment or fragment */
export function shortIri(iri: string): string {
    const m = iri.match(/[#/:]([^#/:]+)\/?$/);
    return m ? m[1]! : iri;
}

/** True if a property value is an XML literal or markup (e.g. GML) - too long to show in a table */
function isMarkupValue(value: unknown): boolean {
    if (value && typeof value === "object" && !Array.isArray(value)) {
        const o = value as Record<string, unknown>;
        if (o.datatype === XML_LITERAL || o["@type"] === XML_LITERAL) return true;
    }
    const s = propertyValueToString(value).trim();
    return s.startsWith("<") && s.endsWith(">");
}

/**
 * A feature's label: the first non-empty `prefLabel`, `label`, `title` or `name` property (matched by local name,
 * so `skos:prefLabel` and `rdfs:label` both count).
 */
export function getFeatureLabel(feature: GeoJSONFeature): string | undefined {
    const props = feature.properties;
    if (!props) return undefined;
    const keys = Object.keys(props);
    for (const name of FEATURE_LABEL_NAMES) {
        for (const key of keys) {
            if (propertyLocalName(key).toLowerCase() === name.toLowerCase()) {
                const s = propertyValueToString(props[key]).trim();
                if (s) return s;
            }
        }
    }
    return undefined;
}

/**
 * Picks a few property keys worth showing as table columns for a list of features.
 *
 * Skips JSON-LD bookkeeping (`@context`, `rdf:type`, `rdf:subject`), label properties (shown separately),
 * markup values (e.g. GML XML literals), long values, and values that are the same for every feature.
 * Prefers properties present on more features and plain values over IRIs.
 *
 * @param features the features (only the first `sampleSize` are looked at)
 * @param max the maximum number of columns
 */
export function pickPropertyColumns(features: GeoJSONFeature[], max = 3, sampleSize = 100): string[] {
    const sample = features.slice(0, sampleSize);
    const stats = new Map<string, { order: number; count: number; iris: number; echoes: number; values: Set<string>; bad: boolean }>();
    sample.forEach(f => {
        const idLocal = f.id !== undefined && f.id !== null ? shortIri(String(f.id)) : undefined;
        Object.entries(f.properties || {}).forEach(([key, value]) => {
            if (IGNORED_PROPERTY_KEYS.has(key)) return;
            const local = propertyLocalName(key);
            if (IGNORED_PROPERTY_LOCAL_NAMES.has(local)) return;
            if (FEATURE_LABEL_NAMES.some(n => n.toLowerCase() === local.toLowerCase())) return;
            let s = stats.get(key);
            if (!s) {
                s = { order: stats.size, count: 0, iris: 0, echoes: 0, values: new Set(), bad: false };
                stats.set(key, s);
            }
            const str = propertyValueToString(value);
            if (isMarkupValue(value) || str.length > 120 || (typeof value === "object" && value !== null && !Array.isArray(value) && !("value" in value) && !("@value" in value) && !("@id" in value))) {
                s.bad = true;
            }
            s.count++;
            if (isIri(str)) s.iris++;
            // a value that just repeats the feature's id (e.g. dcterms:identifier = the feature IRI)
            if (idLocal && shortIri(str) === idLocal) s.echoes++;
            s.values.add(str);
        });
    });
    return [...stats.entries()]
        .filter(([, s]) => !s.bad && s.echoes < s.count && !(sample.length > 1 && s.values.size <= 1))
        .sort(([, a], [, b]) =>
            (b.count - a.count)
            || ((a.iris / a.count) - (b.iris / b.count))
            || (a.order - b.order))
        .slice(0, max)
        .map(([key]) => key);
}

/**
 * Expands a CURIE property key using a JSON-LD `@context` object (as Prez includes in GeoJSON properties).
 *
 * @returns the full IRI, or the key unchanged if it can't be expanded
 */
export function expandPropertyKey(key: string, context: unknown): string {
    if (!context || typeof context !== "object") return key;
    const ctx = context as Record<string, unknown>;
    const i = key.indexOf(":");
    if (i > 0) {
        const ns = ctx[key.slice(0, i)];
        if (typeof ns === "string") return ns + key.slice(i + 1);
        return key;
    }
    const vocab = ctx["@vocab"];
    return typeof vocab === "string" ? vocab + key : key;
}
