/** What each file is for, in one place for every menu that offers one: a
 * layer's result, the file of a table. GeoJSON opens nearly everywhere, so it
 * says where; GeoParquet and CSV say what becomes of the data. */
const GEOJSON = { format: "geojson", label: "GeoJSON", hint: "Opens in QGIS and most web maps" } as const;
const CSV = { format: "csv", label: "CSV", hint: "For spreadsheets. Shapes become text" } as const;

/** The three files of a layer. Layers always carry geometry, so all three
 * are always offered. */
export const LAYER_EXPORT_FORMATS = [
  { format: "geoparquet", label: "GeoParquet", hint: "Every column, for QGIS and data tools" },
  GEOJSON,
  CSV,
] as const;

/** The files of a table: GeoParquet is the very file it is kept in, and a
 * table without geometry has no shapes for GeoJSON or for the words of CSV. */
export function tableExportFormats(spatial: boolean): readonly { format: LayerDataFormat; label: string; hint: string }[] {
  return [
    { format: "geoparquet", label: "GeoParquet", hint: "Every column, exactly as it is here" },
    ...(spatial ? [GEOJSON, CSV] : [{ ...CSV, hint: "For spreadsheets" }]),
  ];
}

export type LayerDataFormat = (typeof LAYER_EXPORT_FORMATS)[number]["format"];

export function isLayerDataFormat(value: unknown): value is LayerDataFormat {
  return LAYER_EXPORT_FORMATS.some((entry) => entry.format === value);
}

export function layerDataFormatLabel(format: LayerDataFormat): string {
  return LAYER_EXPORT_FORMATS.find((entry) => entry.format === format)!.label;
}
