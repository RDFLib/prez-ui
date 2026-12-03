<script lang="ts" setup>
/**
 * A key/value table of a GeoJSON feature's properties, as returned by Prez (CURIE keys, an @context,
 * string / {datatype, value} / array values). IRIs are links; XML literals (e.g. GML) are collapsed.
 */
import { expandPropertyKey, isIri, propertyValueToString } from "prez-lib";

const props = defineProps<{
    properties: Record<string, any> | null | undefined;
}>();

type Value = { kind: "iri" | "text" | "markup" | "json"; text: string; datatype?: string };

const XML_LITERAL = "http://www.w3.org/1999/02/22-rdf-syntax-ns#XMLLiteral";

function toValues(value: unknown): Value[] {
    if (Array.isArray(value)) return value.flatMap(toValues);
    if (value && typeof value === "object") {
        const o = value as Record<string, unknown>;
        const datatype = typeof o.datatype === "string" ? o.datatype : typeof o["@type"] === "string" ? o["@type"] as string : undefined;
        if ("value" in o || "@value" in o || "@id" in o) {
            const text = propertyValueToString(value);
            if (datatype === XML_LITERAL || /^\s*<[\s\S]*>\s*$/.test(text)) return [{ kind: "markup", text, datatype }];
            return [{ kind: isIri(text) ? "iri" : "text", text, datatype }];
        }
        return [{ kind: "json", text: JSON.stringify(value, null, 2) }];
    }
    const text = propertyValueToString(value);
    return [{ kind: isIri(text) ? "iri" : "text", text }];
}

const context = computed(() => props.properties?.["@context"]);

const rows = computed(() => Object.entries(props.properties || {})
    .filter(([key]) => key !== "@context")
    .map(([key, value]) => {
        const iri = expandPropertyKey(key, context.value);
        return { key, iri: iri !== key && isIri(iri) ? iri : undefined, values: toValues(value) };
    }));
</script>

<template>
    <div class="feature-properties overflow-auto">
        <table v-if="rows.length" class="w-full caption-bottom text-sm">
            <tbody>
                <tr v-for="row in rows" :key="row.key" class="border-b align-top">
                    <th scope="row" class="py-2 pr-4 text-left font-medium whitespace-nowrap w-0">
                        <ItemLink v-if="row.iri" :to="row.iri" :title="row.iri">{{ row.key }}</ItemLink>
                        <span v-else>{{ row.key }}</span>
                    </th>
                    <td class="py-2 break-words">
                        <div v-for="(v, i) in row.values" :key="i" :class="i > 0 ? 'mt-1' : ''">
                            <ItemLink v-if="v.kind === 'iri'" :to="v.text">{{ v.text }}</ItemLink>
                            <details v-else-if="v.kind === 'markup'">
                                <summary class="cursor-pointer text-muted-foreground">XML literal ({{ v.text.length.toLocaleString() }} characters)</summary>
                                <pre class="mt-1 whitespace-pre-wrap break-all text-xs bg-muted rounded p-2">{{ v.text }}</pre>
                            </details>
                            <pre v-else-if="v.kind === 'json'" class="whitespace-pre-wrap break-all text-xs bg-muted rounded p-2">{{ v.text }}</pre>
                            <span v-else>{{ v.text }}</span>
                        </div>
                    </td>
                </tr>
            </tbody>
        </table>
        <p v-else class="text-muted-foreground text-sm">This feature has no properties.</p>
    </div>
</template>
