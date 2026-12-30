import { expect, it } from "vitest";
import { LAYER_EXPORT_FORMATS, tableExportFormats } from "./formats";

const words = (formats: readonly { label: string; hint: string }[]) => formats.map(({ label, hint }) => [label, hint]);

it("says what each file is for, and promises shapes only where there are some", () => {
  expect(words(tableExportFormats(true))).toEqual([
    ["GeoParquet", "Every column, exactly as it is here"],
    ["GeoJSON", "Opens in QGIS and most web maps"],
    ["CSV", "For spreadsheets. Shapes become text"],
  ]);
  expect(words(tableExportFormats(false))).toEqual([
    ["GeoParquet", "Every column, exactly as it is here"],
    ["CSV", "For spreadsheets"],
  ]);
  expect(words(LAYER_EXPORT_FORMATS)).toEqual([
    ["GeoParquet", "Every column, for QGIS and data tools"],
    ["GeoJSON", "Opens in QGIS and most web maps"],
    ["CSV", "For spreadsheets. Shapes become text"],
  ]);
});
