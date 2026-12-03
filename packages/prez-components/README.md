# Prez Components
A Vue.js component library for rendering RDF data for use with Prez UI. Uses [`prez-lib`](https://github.com/rdflib/prez-ui/tree/main/packages/prez-lib) for RDF/JS types and processing RDF.

Based on the [shadcn-vue](https://www.shadcn-vue.com) component library.

## Install

```bash
npm install prez-components
```

## Usage

```vue
<script lang="ts" setup>
import { literal, node } from "prez-lib";
import { Node } from "prez-components";

const term = node({
    value: "https://example.com",
    label: literal("term"),
    links: [
        {
            value: "/"
        }
    ],
});
</script>

<template>
    <div>
        <Node :term="term" />
    </div>
</template>
```

Make sure to import the `prez-components` stylesheet:

```typescript
// main.ts
import "prez-components/style.css";
```

For Nuxt:

```typescript
// nuxt.config.ts
export default defineNuxtConfig({
    ...
    css: ["prez-components/style.css"],
    ...
});
```

## Map
`MapView` draws GeoJSON features on a [Leaflet](https://leafletjs.com) map with an OpenStreetMap base map. Leaflet is loaded when the component mounts, so it can be imported during SSR, but it must be rendered client-side only (e.g. inside Nuxt's `<ClientOnly>`).

```vue
<script lang="ts" setup>
import { ref } from "vue";
import { wktToGeoJSON, type GeoJSONFeature } from "prez-lib";
import { MapView } from "prez-components";

const features: GeoJSONFeature[] = [
    { type: "Feature", id: "a", properties: { name: "A point" }, geometry: wktToGeoJSON("POINT (-3.19 55.95)")! },
];
const selected = ref<string | number | null>(null);
</script>

<template>
    <MapView
        :features="features"
        :selected-id="selected"
        height="400px"
        @feature-click="id => selected = id"
    />
</template>
```

| Prop | Default | Description |
| --- | --- | --- |
| `features` | `[]` | GeoJSON features. If a new array starts with the features already drawn, only the new ones are added. |
| `bbox` | `null` | `[minLon, minLat, maxLon, maxLat]` to fit the map to (otherwise it fits the features) |
| `selectedId` | `null` | The ID of the feature to highlight. The map zooms to it unless `noZoomToSelected` is set. |
| `tileUrl` / `attribution` / `maxZoom` | OpenStreetMap, `19` | The base map. Change these for heavy use, see the [OSM tile usage policy](https://operations.osmfoundation.org/policies/tiles/). |
| `height` | `400px` | The map height |
| `featureLabel` | label properties | `(feature) => string`, the hover tooltip (set as text) |
| `featureStyle` | | `(feature) => PathOptions`, a per-feature Leaflet style |

Events: `feature-click (id, feature)` and `ready`. Exposed methods: `zoomToFeature(id)` and `fitBbox(bbox)`.

Feature colours come from the `--pz-map-point`, `--pz-map-line`, `--pz-map-polygon` and `--pz-map-highlight` CSS variables, with dark theme values under `.dark`. See the [spatial documentation](https://github.com/rdflib/prez-ui/tree/main/docs/spatial.md) for more.
