# Spatial pages & maps

Prez UI can show the spatial data a Prez API serves through its [OGC API - Features](https://ogcapi.ogc.org/features/) sub-API, and draws maps of GeoSPARQL geometries on object pages. The maps use [Leaflet](https://leafletjs.com) with an [OpenStreetMap](https://www.openstreetmap.org) base map.

## Contents
- [Pages](#pages)
- [Object pages](#object-pages)
- [Configuration](#configuration)
- [OpenStreetMap tile usage policy](#openstreetmap-tile-usage-policy)
- [Theming](#theming)
- [API requirements & notes](#api-requirements--notes)
- [Using the map in other Vue apps](#using-the-map-in-other-vue-apps)

## Pages
Each `dcat:Dataset` in a catalogue can have its own OGC API - Features endpoint. Prez UI adds these pages for it. They use the same layout and breadcrumb as the rest of the site.

| Route | Page |
| --- | --- |
| `/catalogs/:catalogId/collections/:datasetId/features` | Landing page: title, description, links to the API's own pages, conformance classes |
| `…/features/collections` | The dataset's feature collections, with an overview map of their extents |
| `…/features/collections/:collectionId` | One collection: description, item type, extent, CRS and an extent map |
| `…/features/collections/:collectionId/items` | The collection's features on a map and in a table |
| `…/features/collections/:collectionId/items/:featureId` | One feature: map, properties, an RDF (Turtle) link, and a link to its object page if the API has one |

IDs can be CURIEs (e.g. `bgs625k:Fault`); they are used in paths unchanged, as Prez does.

### The items page
- Features are loaded a page at a time (`NUXT_PUBLIC_MAP_FEATURES_PAGE_SIZE`, default 500). **Load more** loads the next page and **Load all** keeps going until there are no more pages or `NUXT_PUBLIC_MAP_MAX_FEATURES` (default 5,000) features have loaded. **Stop** cancels Load all. The page shows how many features have loaded and says when it stopped at the limit.
- The next page is the response's `next` link. If there isn't one but the page came back full, the next page is requested with the paging parameter the request used (`page`, `offset` or `startindex`), and loading stops at `numberMatched` when the API reports it.
- Clicking a table row highlights the feature on the map and zooms to it. Clicking a feature on the map selects its row, on whichever page of the table it is.
- The table shows the feature ID, a label (`prefLabel`, `label`, `title` or `name`) and a few properties picked from the first page: plain values are preferred, while constant values, GML and other XML literals, long text, and values that repeat the ID are skipped. The filter box searches the loaded features.
- The map starts at the collection's extent.
- These query parameters are passed on to the API: `bbox`, `filter`, `filter-lang` and `datetime` (e.g. `…/items?bbox=-3,54,-2,55`). Whether they work depends on the API.
- GeoJSON and Turtle links open the same request in the API.

### Links into the pages
- On a `dcat:Dataset` object page, Prez UI requests `…/features/collections` once per session. If it responds with at least one collection, a **Features** button and links to each collection's items are shown. Otherwise nothing is shown.
- On a feature page, the **Object page** button is only shown if the API's `/object?uri=` endpoint responds for the feature's IRI (its `rdf:subject` property, which Prez adds).

## Object pages
If an object has a GeoSPARQL geometry, its page shows a small map. The geometry can be read from:
- `geo:asWKT` on the object itself, or
- `geo:asWKT` on a `geo:hasGeometry`, `geo:hasDefaultGeometry`, `geo:hasBoundingBox` or `geo:hasCentroid` node, whether a blank node or a named node in the response.

The WKT is converted to GeoJSON in the browser. Supported: `POINT`, `LINESTRING`, `POLYGON`, their `MULTI` forms, `GEOMETRYCOLLECTION`, `EMPTY`, and Z/M coordinates (dropped).
- Without a CRS IRI, or with CRS84 (`<http://www.opengis.net/def/crs/OGC/1.3/CRS84>`), coordinates are read as longitude, latitude.
- EPSG:4326 (`<http://www.opengis.net/def/crs/EPSG/0/4326>`) is read as latitude, longitude, as that CRS defines.
- Other CRSs (e.g. British National Grid) aren't reprojected. A note under the map says the geometry can't be shown.

Bounding boxes are drawn as dashed outlines. A theme can move or replace the map with the `item-spatial` slot of `ItemPage`.

## Configuration
These are [runtime config](https://nuxt.com/docs/guide/going-further/runtime-config) variables. Set them in `.env` or in the hosting environment.

| Variable | Default | Description |
| --- | --- | --- |
| `NUXT_PUBLIC_ENABLE_SPATIAL` | `true` | Set to `false` to remove the features pages ("Page not found"), the dataset **Features** link and the object page maps. Nothing is requested from the features API. |
| `NUXT_PUBLIC_MAP_TILE_URL` | `https://tile.openstreetmap.org/{z}/{x}/{y}.png` | Base map tile URL template (XYZ). |
| `NUXT_PUBLIC_MAP_TILE_ATTRIBUTION` | `© OpenStreetMap contributors` (with a link to the OSM copyright page) | Attribution shown on the map (HTML). Change it to match your tiles. |
| `NUXT_PUBLIC_MAP_MAX_ZOOM` | `19` | The highest zoom level. Use the highest level your tile server serves. |
| `NUXT_PUBLIC_MAP_FEATURES_PAGE_SIZE` | `500` | The `limit` of each items request. |
| `NUXT_PUBLIC_MAP_MAX_FEATURES` | `5000` | The most features the items page loads. Lower it for detailed polygons or if your users are on phones or older machines. |

With `nuxt build` (a Node server), the values are read when the server starts, so changing them only needs a restart. With `nuxt generate` (static hosting), they are fixed in the generated files, so set them before generating.

## OpenStreetMap tile usage policy
The default base map uses the OpenStreetMap Foundation's tile servers. These are run by volunteers and donations, and their [tile usage policy](https://operations.osmfoundation.org/policies/tiles/) applies to every site that uses them. Prez UI:
- always shows the "© OpenStreetMap contributors" attribution on the map;
- only loads tiles for the area you're looking at. It doesn't prefetch or download tiles in bulk, and offline use isn't supported;
- caps the zoom at 19, the highest level the standard layer serves;
- leaves the browser's default `Referer` header in place, which the policy requires.

The policy asks heavy users to use another tile provider or run their own server. For a busy production site, point `NUXT_PUBLIC_MAP_TILE_URL` and `NUXT_PUBLIC_MAP_TILE_ATTRIBUTION` at your own tile server or a commercial provider. If the provider needs an API key, check that the key is allowed in browser requests, because the tile URL is visible to everyone.

## Theming
- Feature colours come from CSS variables on `.pz-map`: `--pz-map-point`, `--pz-map-line`, `--pz-map-polygon` and `--pz-map-highlight` (the selected feature). There are light defaults and dark defaults under `.dark`. When the theme class on `<html>` or `<body>` changes, the map reads the colours again.
  ```css
  .pz-map {
      --pz-map-polygon: #0f766e;
      --pz-map-highlight: #dc2626;
  }
  ```
- In the dark theme the base map is darkened with a CSS filter. Override `.dark .pz-map .leaflet-tile-pane` to change that, e.g. if you use dark tiles.
- Points are drawn as circles and lines as strokes. Polygons get a translucent fill. Lines and polygons too small to see at the current zoom are also drawn as dots until you zoom in.
- The new components can be overridden like any other: `MapView`, `FeatureTable`, `FeaturePropertiesTable`, `ItemMap`, `DatasetFeaturesLink` and `FeaturesPageLayout`. So can the pages in `app/pages/catalogs/[catalogId]/collections/[datasetId]/features/`.
- `ItemPage` has an `item-spatial` slot, after `item-top`, holding the dataset features link and the object map.

## API requirements & notes
The pages use the endpoints Prez serves for a dataset under `/catalogs/{catalogId}/collections/{datasetId}/features/`: the landing page (requested with the trailing slash), `conformance`, `collections`, `collections/{collectionId}`, `collections/{collectionId}/items` (as GeoJSON, `_mediatype=application/geo+json`) and `collections/{collectionId}/items/{featureId}`. Nothing in the Prez API needs to change.

Things to know:
- **CORS.** As with the rest of Prez UI, the browser calls the API directly, so the API has to send `Access-Control-Allow-Origin` for the UI's origin, error responses included.
- **Redirects.** If the API redirects `…/features` to an `http://` URL, browsers on an `https://` site block it. Prez UI requests `…/features/` to avoid that redirect. Links from the API that point at the API's own host are upgraded to the scheme the UI was configured with.
- **Paging.** If the items response has no `next` link, the fallback above is used. A server that ignores the paging parameter would return the same page again; Prez UI stops when a page brings no new features.
- **Large pages.** Keep `NUXT_PUBLIC_MAP_FEATURES_PAGE_SIZE` to what the API can return quickly. Very large `limit` values may be slow or cut short by the server.
- **Feature properties.** Prez returns CURIE keys and an `@context`. Keys are linked to their expanded IRIs, IRIs are links, and XML literals (e.g. GML) are collapsed.

## Using the map in other Vue apps
`MapView` is exported by `prez-components`. It loads Leaflet itself when it mounts, so render it client-side only (e.g. inside Nuxt's `<ClientOnly>`). See the [prez-components README](../packages/prez-components/README.md#map).

The WKT, GeoJSON, bbox, OGC API - Features URL and paging helpers are exported by `prez-lib`:
- `parseWkt`, `wktToGeoJSON`, `getNodeGeometries`
- `featuresBbox`, `getFeaturesPaths`, `buildFeatureItemsUrl`, `getNextPageUrl`
- `getFeatureCollections`, `getFeatureItems`, …
