import { ACCOUNT_ACTOR_SCHEMA, DOCUMENT_FACT_PROPERTIES, DOCUMENT_FACT_SCHEMA, editRevisionParam, editRevisionResponses } from "./openapi-document-facts";
import { mapChildren } from "./openapi-map-children";
import { mapAccess } from "./openapi-map-access";
import { authenticatedOp } from "./openapi-authenticated";
import { HISTORY_MOVE, LOCAL_READ } from "./operation-mcp";
import { READ_ONLY, writes, resource } from "./operation-metadata";
import { op, jsonOk, pathParam } from "./openapi-helpers";
import { DRAWING_CHANGE_SCHEMA, DRAWING_VERSION_SCHEMA } from "./openapi-tool-responses";

/** The change-group marker, documented on every operation that
 * lands on the undo timeline. External tools expose the declared argument name;
 * the assistant loop owns its turn marker at the HTTP layer. */
export const changeGroupParam = {
  name: "X-Change-Group",
  "x-tool-name": "change_group",
  in: "header",
  required: false,
  schema: { type: "string", pattern: "^[\\w-]{1,64}$" },
  description:
    "Optional group marker: consecutive edits in a group form a step on " +
    "the map's undo timeline, and an edit from outside the group between them starts a new one. " +
    "One turn can span several steps. Grouping never crosses actors. The in-product " +
    "assistant stamps each turn automatically; any agent may group its " +
    "own related edits the same way.",
};

/** Which step an undo or redo means. Optional for the caller of a step the
 * map's revision already names, so programs written before keep working. */
export const historyStepParam = {
  name: "X-History-Step",
  "x-tool-name": "step",
  in: "header",
  required: false,
  schema: { type: "string", format: "uuid" },
  description:
    "The id of the step you mean: the first step of undoTarget or redoTarget in the map's history, " +
    "or the historyStep a drawing answered with. Required when that step is a drawn shape, because the map's " +
    "editRevision does not tell one shape from the next; without it 400 invalid_request. When another step comes next by now: " +
    "409 history_changed, with no changes. Read the history again.",
};

/** Which state of its drawing the caller saw. The step alone cannot say it:
 * taken back and done again, it has the same id. */
const drawingVersionParam = {
  name: "X-Drawing-Version",
  "x-tool-name": "drawing_version",
  in: "header",
  required: false,
  schema: { type: "string" },
  description:
    "The version of the drawing you saw, from `drawing` on the step of a drawn shape, `drawings` in a layer's render, or the answer " +
    "to your last change of it. Optional, and read for a drawn shape's step alone. When the drawing has another version by now, " +
    "also with the same step next: 409 history_changed, with no changes. Without it only the step is compared.",
};

/** What undo and redo say of a drawn shape, whose step is not a row of the
 * map's but a change of the drawn table. */
const SHAPE_REPLAY =
  "Each drawn, moved or deleted shape is a step of its own, also within one turn: name it in X-History-Step, the tool's `step` argument. " +
  "X-Drawing-Version, the `drawing_version` argument, says which version of the drawing you saw: with another one by now nothing is replayed. " +
  "Only the person who drew the table's shapes can replay it; anyone else is refused with forbidden, and the steps before it wait: none is skipped. " +
  "It rewrites the drawn table, and the map keeps its editRevision, also for the first shape of a drawing. At or below 512 MB free on the data volume it answers 409 storage_full. ";

export const HISTORY_PATHS = {
      "/api/maps/{id}/history": {
        get: op(mapChildren(mapAccess({
          summary: "Undo/redo availability",
          description:
            "Whether the map currently has anything to undo or redo. Every " +
            "qualifying change (style, viz, filters, names, visibility, " +
            "layer add/delete, basemap, note, legend, layer order, timeline " +
            "dock, and each shape drawn, moved or deleted by somebody who may " +
            "change the map) lands on one per-map history, whoever made it; viewport " +
            "moves, publish state, and a playing timeline do not. Every other " +
            "step gives the map a new editRevision, and so does the first shape " +
            "of a drawing, which makes its layer. Further shapes, moves and " +
            "deletions leave it, as does undo or redo of a shape, so the " +
            "same editRevision can stand beside another undoTarget. A shape " +
            "changed by a drawer who may not change the map makes no step and " +
            "takes that shape's earlier steps out of the history. Deleting a " +
            "drawn layer or its dataset takes its shapes' steps out of the " +
            "history. The images of shapes a map keeps for undo hold 8 MiB in all: " +
            "past that its oldest steps go.",
          tag: "Maps",
          tool: "get_history", mcp: LOCAL_READ,
          display: {"verb": "Read the undo state of the map {subject}", "subject": {"resource": "maps", "argument": "id"}},
          relevance: [],
          effects: READ_ONLY,
          parameters: [pathParam("id", "Map id.")],
          responses: { "200": jsonOk("#/components/schemas/History") },
        }))),
      },
      "/api/maps/{id}/undo": {
        post: op(mapChildren(mapAccess({
          summary: "Undo the newest change",
          description:
            "Reverts the latest step on the map's history. Consecutive " +
            "edits in a group form a step, and an edit from outside the " +
            "group between them starts a new one, so one turn's edits can " +
            "span several steps. Grouping never crosses actors. Restores are verbatim: exactly the values " +
            "stored before the change. Returns the refreshed map with fresh " +
            "availability and a fresh editRevision, but for a drawn shape; 409 invalid_request when there is nothing to undo, " +
            "or 409 stale_revision when the seen revision is no longer current, including during SQL admission. Redo " +
            "re-applies the stored change. " + SHAPE_REPLAY +
            "Undoing a drawing's first shape leaves its empty layer. A replay that would change a " +
            "publication setting (the widget publication toggle or a " +
            "layer's published fields) is the map owner's alone: anyone " +
            "else is refused whole with forbidden, and nothing is restored.",
          tag: "Maps",
          tool: "undo_change", mcp: HISTORY_MOVE,
          display: {"verb": "Undid a change on the map {subject}", "subject": {"resource": "maps", "argument": "id", "name": ["name"]}},
          effects: writes(resource("maps", "id"), resource("layers"), resource("tables")),
          parameters: [pathParam("id", "Map id."), editRevisionParam, historyStepParam, drawingVersionParam],
          responses: { ...editRevisionResponses, "200": jsonOk("#/components/schemas/MapWithHistory") },
        }))),
      },
      "/api/maps/{id}/redo": {
        post: op(mapChildren(mapAccess({
          summary: "Redo the newest undone change",
          description:
            "Re-applies the most recently undone step exactly as it was stored. " +
            "Consecutive edits in a group form a step, and an edit from outside the group between them starts a new one. " +
            "One turn can span several steps. Grouping never crosses actors. Any fresh edit after an undo " +
            "discards the redo branch. Returns a fresh editRevision, but for a drawn shape, never an older token even when values match. " +
            "409 invalid_request when there is nothing to redo, or 409 stale_revision when the seen revision is no longer current, including during SQL admission. " +
            SHAPE_REPLAY +
            "A replay that would change a publication setting (the widget " +
            "publication toggle or a layer's published fields) is the map " +
            "owner's alone: anyone else is refused whole with forbidden, " +
            "and nothing is restored.",
          tag: "Maps",
          tool: "redo_change", mcp: HISTORY_MOVE,
          display: {"verb": "Redid a change on the map {subject}", "subject": {"resource": "maps", "argument": "id", "name": ["name"]}},
          effects: writes(resource("maps", "id"), resource("layers"), resource("tables")),
          parameters: [pathParam("id", "Map id."), editRevisionParam, historyStepParam, drawingVersionParam],
          responses: { ...editRevisionResponses, "200": jsonOk("#/components/schemas/MapWithHistory") },
        }))),
      },
};

export const MCP_PATHS = {
      "/api/mcp": {
        post: authenticatedOp({
          summary: "MCP endpoint",
          description:
            "Model Context Protocol over the streamable HTTP transport, " +
            "stateless. Supply an account API token in Authorization: Bearer on every request. Tools use the caller’s current permissions, including admin checks. Cookie callers use a short-lived server delegation tied to their session. Every internal hop rechecks current access; credentials never enter model input or retained confirmation state. Point a token-capable MCP client at this URL to get one tool per " +
            "documented operation (the operation's x-tool name). External " +
            "agents bring their own model; no server-side model credential " +
            "is needed. The whole journey (upload, SQL, layer, style, " +
            "publish) is completable through these tools.",
          tag: "Agents",
          tool: false,
          effects: writes(resource("maps"), resource("layers"), resource("tables"), resource("publications"), resource("recipes"), resource("runs"), resource("projects"), resource("connections"), resource("palettes"), resource("settings"), resource("caches"), resource("basemaps"), resource("templates"), resource("assistant")),
          requestBody: {
            "x-byte-limit": 16_777_216,
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  description: "A JSON-RPC 2.0 MCP message.",
                },
              },
            },
          },
          responses: {
            "200": {
              description:
                "JSON-RPC response, as application/json or text/event-stream.",
              content: {
                "application/json": { schema: { type: "object", description: "A JSON-RPC 2.0 MCP response." } },
                "text/event-stream": { schema: { type: "string", description: "The JSON-RPC 2.0 MCP response as server-sent events." } },
              },
            },
          },
        }),
      },
};

export const HISTORY_SCHEMAS = {
        HistoryTarget: {
          type: ["object", "null"],
          properties: {
            eligible: { type: "boolean", description: "Whether the caller may replay the entire target under current edit, SQL and publication rules, and for a drawn shape, whether the caller drew it." },
            reason: { type: ["string", "null"], description: "The refusal reason, or null when eligible." },
            steps: { type: "array", items: { type: "object", properties: {
              id: { type: "string" }, scope: { type: "string", enum: ["map", "layer", "shape"] },
              targetId: { type: "string", description: "The map or the layer the step changed; for a drawn shape, the layer it was drawn into." },
              name: { type: "string", description: "What the step changed: the map's or the layer's name now, or for a layer that is not on the map the one it had last. A drawn shape has the name of the layer it was drawn into." },
              featureId: { type: "string", description: "On the step of a drawn shape, for a caller who can read the drawing: the shape's id in the sketch's features." },
              drawing: { ...DRAWING_VERSION_SCHEMA, description: "On the step of a drawn shape, for a caller who can read the drawing: the drawing, and the version it is in now." },
              op: { type: "string", enum: ["add", "update", "delete"] },
              follows: { type: "boolean", enum: [true], description: "On a step of the map that is only a part of adding or removing a layer: the widgets bound to the layer, or its place in the legend." },
              createdAt: { type: "string", format: "date-time" },
              author: ACCOUNT_ACTOR_SCHEMA,
            }, required: ["id", "scope", "targetId", "name", "op", "author", "createdAt"] } },
          }, required: ["eligible", "reason", "steps"],
        },
        History: {
    allOf: [DOCUMENT_FACT_SCHEMA],
          type: "object",
          description:
            "Undo/redo availability on the map's timeline.",
          properties: {
      ...DOCUMENT_FACT_PROPERTIES,
            canUndo: { type: "boolean" },
            canRedo: { type: "boolean" },
            undoTarget: { $ref: "#/components/schemas/HistoryTarget" },
            redoTarget: { $ref: "#/components/schemas/HistoryTarget" },
          },
          required: ["canUndo", "canRedo", "undoTarget", "redoTarget"],
        },
        MapWithHistory: {
          allOf: [
            { $ref: "#/components/schemas/MapWithLayers" },
            {
              type: "object",
              properties: {
                history: { $ref: "#/components/schemas/History" },
                drawing: { ...DRAWING_CHANGE_SCHEMA, description: "After the step of a drawn shape: the version the drawing has now, and the `previous` one." },
              },
              required: ["history"],
            },
          ],
        },
};
