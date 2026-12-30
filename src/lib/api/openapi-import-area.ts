import { datasetAccess } from "./openapi-dataset-access";
import { ERROR_RESPONSE, op } from "./openapi-helpers";
import { LOCAL_READ } from "./operation-mcp";
import { READ_ONLY } from "./operation-metadata";
import { OVERTURE_THEMES } from "@/lib/overture/catalogue";

const shares = Object.entries(OVERTURE_THEMES).map(([theme, { budgetFactor }]) => `${theme} ${budgetFactor}`).join(", ");

/** In the runtime configuration: what one import may cover. */
export const IMPORT_AREA_SCHEMA = {
  type: "object",
  required: ["overture", "osm"],
  description:
    "The largest area one import may cover, in km², measured as the box around the shape. " +
    `An Overture theme takes a share of its number: ${shares}. A country or a state of the divisions theme has no limit.`,
  properties: { overture: { type: "number" }, osm: { type: "number" } },
};

export const IMPORT_AREA_PATHS = {
  "/api/imports/start-area": {
    get: op(datasetAccess({
      summary: "Read where an area to import starts",
      description:
        "One box around the caller's data, for the bbox of an Overture or OpenStreetMap import: " +
        "the dataset changed last, joined with those that overlap it, not all of them. " +
        "Null when no dataset has a place. It says nothing else of the datasets, and it can be larger than " +
        "one import may cover (importAreaKm2 in the runtime configuration).",
      tag: "Tables",
      tool: "read_import_start_area", mcp: LOCAL_READ,
      display: {"verb": "Read where an area to import starts"},
      effects: READ_ONLY,
      parameters: [{
        name: "project", in: "query", required: false, schema: { type: "string" },
        description: "A project's id: its datasets, whoever owns them, instead of the caller's own.",
      }],
      responses: {
        "200": {
          description: "The box, or null.",
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["area"],
                properties: {
                  area: {
                    type: ["array", "null"], items: { type: "number" }, minItems: 4, maxItems: 4,
                    description: "[west, south, east, north] in WGS 84 degrees.",
                  },
                },
              },
            },
          },
        },
        "404": ERROR_RESPONSE,
      },
    })),
  },
};
