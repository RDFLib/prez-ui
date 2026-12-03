/**
 * Map defaults.
 *
 * The defaults use the OpenStreetMap Foundation's standard tile server. Its tile usage policy
 * (https://operations.osmfoundation.org/policies/tiles/) requires the attribution to be shown,
 * forbids bulk downloading and prefetching, and asks heavy users to run their own tile server.
 * Pass your own `tileUrl` / `attribution` to MapView for production use with significant traffic.
 */

/** OpenStreetMap standard tile layer URL */
export const OSM_TILE_URL = "https://tile.openstreetmap.org/{z}/{x}/{y}.png";

/** The attribution required by the OpenStreetMap tile usage policy (HTML) */
export const OSM_ATTRIBUTION = '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a> contributors';

/** The highest zoom level the OpenStreetMap standard tile layer serves */
export const OSM_MAX_ZOOM = 19;

/** Default colours, used when the `--pz-map-*` CSS variables are not set */
export const MAP_DEFAULT_COLOURS = {
    point: "#e11d48",
    line: "#2563eb",
    polygon: "#7c3aed",
    highlight: "#f59e0b",
};

export type MapColours = typeof MAP_DEFAULT_COLOURS;

/** Reads the map colours from the `--pz-map-point`, `--pz-map-line`, `--pz-map-polygon` and `--pz-map-highlight` CSS variables */
export function readMapColours(el: Element): MapColours {
    const style = getComputedStyle(el);
    const read = (name: string, fallback: string) => style.getPropertyValue(name).trim() || fallback;
    return {
        point: read("--pz-map-point", MAP_DEFAULT_COLOURS.point),
        line: read("--pz-map-line", MAP_DEFAULT_COLOURS.line),
        polygon: read("--pz-map-polygon", MAP_DEFAULT_COLOURS.polygon),
        highlight: read("--pz-map-highlight", MAP_DEFAULT_COLOURS.highlight),
    };
}

export type GeometryKind = "point" | "line" | "polygon";

/** Groups GeoJSON geometry types into points, lines and polygons for styling */
export function geometryKind(type: string | undefined): GeometryKind {
    switch (type) {
        case "Point":
        case "MultiPoint":
            return "point";
        case "LineString":
        case "MultiLineString":
            return "line";
        default:
            return "polygon";
    }
}
