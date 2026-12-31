import { DOCUMENT_FACT_PROPERTIES, EDIT_REVISION_SCHEMA, editRevisionParam, editRevisionResponses } from "./openapi-document-facts";
import { datasetAccess } from "./openapi-dataset-access";
import { ownedCreationOp } from "./openapi-owned-creation";
import { DRAWING_CHANGE_SCHEMA, HISTORY_STEP_SCHEMA, SKETCH_ROW_COUNT_RESPONSE } from "./openapi-tool-responses";
import { LOCAL_ADD, LOCAL_DELETE, LOCAL_READ, LOCAL_REPLACE } from "./operation-mcp";
import { READ_ONLY, stepped, writes, resource } from "./operation-metadata";
import { op, pathParam, ERROR_RESPONSE } from "./openapi-helpers";

/** The layer a caller draws into. */
const DRAWN_LAYER_ID = {
  type: "string",
  description:
    "The layer the sketch was drawn with. Where that layer is gone from its " +
    "map, as when somebody else deleted it and the dataset stayed, the " +
    "change is refused with `sketch_gone` and nothing is stored that no " +
    "map would show. Without it the change is stored all the same.",
};

/** The name a caller may give the shape it sends. */
const SENT_SHAPE_ID = {
  type: "string",
  format: "uuid",
  description:
    "The shape's id, a UUID of your own; without one the server gives it " +
    "one. When no answer comes, send the same request again with the same " +
    "id: a shape that is stored already is answered as it was the first " +
    "time and is not drawn twice.",
};

export const SKETCH_PATHS = {
  "/api/maps/{id}/sketches": {
    get: op(datasetAccess({
      summary: "List a map's sketch datasets",
      description:
        "The sketch datasets drawn on this map, each with its " +
        "table, owning layer and per-kind feature counts — what the " +
        "builder's card copy and cascade confirmation read.",
      tag: "Sketches",
      tool: "list_map_sketches", mcp: LOCAL_READ,
      display: {"verb": "Listed the sketches of the map {subject}", "subject": {"resource": "maps", "argument": "id"}},
      effects: READ_ONLY,
      parameters: [pathParam("id", "Map id.")],
      responses: {
        "200": {
          description: "The map's sketches.",
          content: {
            "application/json": {
              schema: {
                type: "array",
                items: {
                  type: "object",
                  properties: {
                    ...DOCUMENT_FACT_PROPERTIES,
                    table: { type: "string" },
                    tableId: { type: "string" },
                    mapId: { type: "string" },
                    layerId: { type: ["string", "null"] },
                    rowCount: { type: "integer" },
                    counts: {
                      type: "object",
                      description: "Feature count per drawn kind.",
                    },
                  },
                  required: ["table", "tableId", "mapId", "rowCount"],
                },
              },
            },
          },
        },
      },
    })),
    post: ownedCreationOp(datasetAccess({
      summary: "Start a sketch with its first feature",
      description:
        "First commit of a draw session: mints the sketch " +
        "dataset — named from the map's name plus _sketch, advancing " +
        "a visible numeric suffix on collision — and its owning layer " +
        "together, provenance recorded. The new layer gives the map a " +
        "new editRevision. The shape is a step of the " +
        "map's history: undoing it takes the shape and leaves the " +
        "empty layer. The feature " +
        "passes the same structural gate as every later commit: kind " +
        "one of point, line, polygon, rectangle, circle, freehand; " +
        "geometry the kind's GeoJSON family (polygon kinds are one " +
        "closed ring, no holes); at most 10,000 vertices. Anyone who " +
        "may change the map's content draws on it: the dataset is " +
        "the drawer's own, filed into the map's project where the drawer " +
        "may file, and the layer names it in the map's SQL home, " +
        "qualified with the drawer's SQL name when that home is someone " +
        "else's.",
      tag: "Sketches",
      storage: "write", tool: "create_sketch", mcp: LOCAL_ADD,
      display: {"verb": "Started a sketch on the map {subject}", "subject": {"resource": "maps", "argument": "id"}},
      effects: stepped(writes(resource("tables", "", "tableId"), resource("layers", "", "layerId"), resource("maps", "id"))),
      parameters: [pathParam("id", "Map id."), editRevisionParam],
      requestBody: {
        "x-byte-limit": 16_777_216,
        required: true,
        content: {
          "application/json": {
            schema: {
              type: "object",
              required: ["feature"],
              properties: {
                feature: {
                  type: "object",
                  required: ["kind", "geometry"],
                  properties: {
                    kind: {
                      type: "string",
                      enum: [
                        "point",
                        "line",
                        "polygon",
                        "rectangle",
                        "circle",
                        "freehand",
                      ],
                    },
                    geometry: {
                      type: "object",
                      description:
                        "GeoJSON Point, LineString or Polygon " +
                        "matching the kind.",
                    },
                  },
                },
                featureId: SENT_SHAPE_ID,
              },
            },
          },
        },
      },
      responses: {
        "201": {
          description: "The minted sketch and resulting map editRevision.",
          content: {
            "application/json": {
              schema: {
                type: "object",
                allOf: [EDIT_REVISION_SCHEMA],
                properties: {
                  table: { type: "string" },
                  tableId: { type: "string" },
                  layerId: { type: "string" },
                  layerName: { type: "string" },
                  featureId: { type: "string" },
                  historyStep: HISTORY_STEP_SCHEMA,
                  drawing: DRAWING_CHANGE_SCHEMA,
                },
                required: ["table", "layerId", "featureId", "historyStep", "drawing"],
              },
            },
          },
        },
        ...editRevisionResponses,
      },
    })),
  },
  "/api/sketches/{name}/features": {
    get: op(datasetAccess({
      summary: "Read a sketch's drawn features",
      description:
        "Every drawn feature with its stable id, kind and geometry " +
        "— the identity the select tool and vertex handles use. The " +
        "answer, envelope included, is bounded by Bytes drawn per layer " +
        "(renderCapBytes), counted as it is built; above it the read " +
        "answers 422 render_bytes_exceeded with no partial result. " +
        "Changes to the sketch are not held to that limit.",
      tag: "Sketches",
      tool: "get_sketch_features", mcp: LOCAL_READ,
      display: {"verb": "Read the features of the sketch {subject}", "subject": {"resource": "tables", "argument": "name"}},
      effects: READ_ONLY,
      parameters: [pathParam("name", "Sketch table name.")],
      responses: {
        "200": {
          description: "The features.",
          content: {
            "application/json": {
              schema: {
                type: "object",
                properties: { features: { type: "array" } },
                required: ["features"],
              },
            },
          },
        },
        "422": ERROR_RESPONSE,
      },
    })),
    post: op(datasetAccess({
      summary: "Append one drawn feature",
      description:
        "Commits one more shape into the session's dataset, " +
        "under the same structural gate and vertex ceiling as the " +
        "first. The dataset's id and name never change; the artifact " +
        "is rewritten and every dependent layer's render refreshes. " +
        "Each shape is a history step of its own, also within one " +
        "turn, and leaves the map's editRevision as it is. " +
        "A sketch's features change only by its drawer, whatever the " +
        "map's role grants; anyone else who reaches it is refused with " +
        "forbidden.",
      tag: "Sketches",
      storage: "write", tool: "append_sketch_feature", mcp: LOCAL_ADD,
      display: {"verb": "Added a feature to the sketch {subject}", "subject": {"resource": "tables", "argument": "name"}},
      effects: stepped(writes(resource("tables", "name"))),
      parameters: [pathParam("name", "Sketch table name.")],
      requestBody: {
        "x-byte-limit": 16_777_216,
        required: true,
        content: {
          "application/json": {
            schema: {
              type: "object",
              required: ["feature"],
              properties: { feature: { type: "object" }, featureId: SENT_SHAPE_ID, layerId: DRAWN_LAYER_ID },
            },
          },
        },
      },
      responses: {
        "201": {
          description: "The appended feature's id, the new count, its history step and the drawing's version.",
          content: {
            "application/json": {
              schema: {
                type: "object",
                properties: {
                  featureId: { type: "string" },
                  rowCount: { type: "integer" },
                  historyStep: HISTORY_STEP_SCHEMA,
                  drawing: DRAWING_CHANGE_SCHEMA,
                },
                required: ["featureId", "rowCount", "historyStep", "drawing"],
              },
            },
          },
        },
        "400": { description: "The feature failed the structural gate." },
        "409": {
          description: "`sketch_gone`: the sketch, or the layer that `layerId` names, was deleted; nothing written.",
        },
      },
    })),
  },
  "/api/sketches/{name}/features/{featureId}": {
    patch: op(datasetAccess({
      summary: "Move one vertex of a drawn polygon",
      description:
        "The one permitted edit: move exactly one vertex of a " +
        "polygon or freehand feature. Kind and vertex count are " +
        "preserved; points, lines, rectangles and circles refuse; the " +
        "moved ring passes the same structural gate as a fresh commit. " +
        "The move is a step of the map's history. " +
        "Only the sketch's drawer moves a vertex.",
      tag: "Sketches",
      storage: "write", tool: "move_sketch_vertex", mcp: LOCAL_REPLACE,
      display: {"verb": "Moved a vertex of the sketch {subject}", "subject": {"resource": "tables", "argument": "name"}},
      effects: stepped(writes(resource("tables", "name"))),
      parameters: [
        pathParam("name", "Sketch table name."),
        pathParam("featureId", "Drawn feature id."),
      ],
      requestBody: {
        "x-byte-limit": 16_777_216,
        required: true,
        content: {
          "application/json": {
            schema: {
              type: "object",
              required: ["vertexIndex", "position"],
              properties: {
                vertexIndex: {
                  type: "integer",
                  description:
                    "Ring index, 0-based, excluding the closing " +
                    "position; moving index 0 moves the closure too.",
                },
                position: {
                  type: "array",
                  description: "[longitude, latitude], in range.",
                },
                layerId: DRAWN_LAYER_ID,
              },
            },
          },
        },
      },
      responses: {
        "200": SKETCH_ROW_COUNT_RESPONSE,
        "400": { description: "Bad index or out-of-range position." },
        "409": { description: "Not a polygon-kind feature, or `sketch_gone`: the layer that `layerId` names was deleted." },
      },
    })),
    delete: op(datasetAccess({
      summary: "Delete one drawn feature",
      description:
        "Removes exactly that row, as a step of the map's history: " +
        "undoing it gives the same shape back. The dataset keeps its id " +
        "and name; deleting the last row leaves the empty dataset " +
        "and its layer in place. Only the sketch's drawer deletes a " +
        "feature.",
      tag: "Sketches",
      storage: "write", tool: "delete_sketch_feature", mcp: LOCAL_DELETE,
      display: {"verb": "Deleted a feature of the sketch {subject}", "subject": {"resource": "tables", "argument": "name"}},
      effects: stepped(writes(resource("tables", "name"))),
      parameters: [
        pathParam("name", "Sketch table name."),
        pathParam("featureId", "Drawn feature id."),
        { name: "layerId", in: "query", required: false, schema: { type: "string" }, description: DRAWN_LAYER_ID.description },
      ],
      responses: {
        "200": SKETCH_ROW_COUNT_RESPONSE,
        "404": { description: "No such drawn feature." },
        "409": { description: "`sketch_gone`: the layer that `layerId` names was deleted; nothing written." },
      },
    })),
  },
  "/api/sketches/{name}": {
    delete: op(datasetAccess({
      summary: "Delete a sketch and its owning layer — the cascade",
      description:
        "Only the sketch's drawer deletes it. On the drawer's own map " +
        "it deletes the provenance-named owning layer, its bound " +
        "widgets, the dataset, the artifact and the tile artifacts " +
        "together; on someone else's map the dataset goes and the " +
        "layer stays, failing by name, since deleting a dataset never " +
        "changes another person's map. Deliberately not undoable: no history step " +
        "is written and steps targeting the owner leave the timeline. " +
        "Copies and other layers over the same table keep ordinary " +
        "deletion behavior and enter the standing missing-table state.",
      tag: "Sketches",
      tool: "delete_sketch", mcp: LOCAL_DELETE,
      display: {"verb": "Deleted the sketch {subject}", "subject": {"resource": "tables", "argument": "name"}},
      effects: writes(resource("tables", "name"), resource("layers"), resource("maps")),
      parameters: [pathParam("name", "Sketch table name.")],
      responses: {
        "200": { description: "Layer and dataset are gone. A changed surviving map carries its resulting editRevision.", content: { "application/json": { schema: {
          type: "object", properties: { mapId: { type: ["string", "null"] }, layerId: { type: ["string", "null"] }, editRevision: DOCUMENT_FACT_PROPERTIES.editRevision }, required: ["mapId", "layerId"],
          anyOf: [{ properties: { mapId: { type: "string" } }, required: ["editRevision"] }, { properties: { mapId: { type: "null" } } }],
        } } } },
        "404": { description: "Not a sketch dataset." },
      },
    })),
  },
};
