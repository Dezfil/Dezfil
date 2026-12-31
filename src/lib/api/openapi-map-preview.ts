import { mapAccess } from "./openapi-map-access";
import { LOCAL_READ } from "./operation-mcp";
import { READ_ONLY } from "./operation-metadata";
import { op, jsonOk, pathParam } from "./openapi-helpers";

/** `preview`, on a signed-in read whose published twin answers a page's
 * readers: the same answer, for a map that need not be published. */
export const PREVIEW_FLAG = {
  type: "boolean",
  description:
    "True asks for what the map's published page would be answered, in the caller's own reach: what a " +
    "page that shows GET /api/maps/{id}/preview asks next. The map is taken as stored, hidden layers and " +
    "widgets answer as ones that do not exist, only published fields are carried, and an error carries the " +
    "documented sentence for its code. Private, no-store. Omitted or false, the answer is the builder's.",
};

export const MAP_PREVIEW_PATHS = {
  "/api/maps/{id}/preview": {
    get: op(mapAccess({
      summary: "Preview the page a map's readers would get",
      description:
        "The map as its published page would show it, whether or not it is published: the answer of " +
        "GET /api/published/{token}, assembled by the same code from the map as stored, for a caller who " +
        "reaches the map and in the caller's own reach. Hidden layers are missing and feature properties " +
        "carry exactly each layer's effective published field set. A draft is shown with the settings that " +
        "publishing it now would store: `theme` and `viewerControls`, as POST /api/maps/{id}/publish takes them " +
        "and under the same checks, so a choice can be looked at before the map is public. For the map's owner one that " +
        "is left out is the saved one, as it is in publishing; nobody else is told what the owner saved. A published map is " +
        "shown with its stored settings, so neither changes anything there. A layer whose data the caller may not read " +
        "is an errored layer and is listed in `unavailableLayers`: readers get the map in its owner's reach, " +
        "so they may see it. Nothing is written and nothing becomes public. No answer names a publication " +
        "or an address of one: tiles and the satellite style are named at the addresses a signed-in caller " +
        "uses. What a page asks next is asked with `preview` in the body: the widget values of " +
        "POST /api/maps/{id}/widget-values, a computed layer under a selection of " +
        "POST /api/layers/{id}/render, and a layer's extent of POST /api/layers/{id}/extent.",
      tag: "Publish",
      tool: "preview_map", mcp: LOCAL_READ,
      display: {"verb": "Previewed the page of the map {subject}", "subject": {"resource": "maps", "argument": "id"}},
      relevance: [],
      effects: READ_ONLY,
      parameters: [
        pathParam("id", "Map id."),
        {
          name: "theme",
          in: "query",
          required: false,
          schema: { type: "string", enum: ["light", "dark"] },
          description:
            "The mode a draft is shown in, as publishing takes it: dark where none is given or saved. A published map " +
            "is shown in its stored mode whatever this says. Any other value is refused.",
        },
        {
          name: "viewerControls",
          in: "query",
          required: false,
          style: "deepObject",
          explode: true,
          schema: { $ref: "#/components/schemas/ViewerControlsInput" },
          description:
            "The reader controls a draft is shown with, as publishing takes them: one that is left out is on. In " +
            "the address each is a parameter of its own, as in viewerControls[tilt]=false. A published map is shown " +
            "with its stored ones whatever this says. An unknown control, or a value other than true or false, is refused.",
        },
      ],
      responses: {
        "200": jsonOk("#/components/schemas/MapPreview",
          "Success. Private, no-store and without an entity tag: made for this request and kept nowhere."),
      },
    })),
  },
};

export const MAP_PREVIEW_SCHEMAS = {
  MapPreview: {
    description: "A map as its published page would show it to a reader, as far as the caller may read it.",
    allOf: [
      { $ref: "#/components/schemas/PublishedView" },
      {
        type: "object",
        properties: {
          unavailableLayers: {
            type: "array",
            items: { type: "string" },
            description:
              "The ids of the visible layers that read data the caller may not, in the order of `layers`, where each " +
              "is an errored layer. Always empty for the map's owner, whose reach is the readers'.",
          },
        },
        required: ["unavailableLayers"],
      },
    ],
  },
};
