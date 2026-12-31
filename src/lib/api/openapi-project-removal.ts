import { DOCUMENT_RESULTS_SCHEMA } from "./openapi-document-facts";
import { ERROR_RESPONSE, jsonOk, op, pathParam } from "./openapi-helpers";
import { projectAccess } from "./openapi-project-access";
import { LOCAL_READ, type McpConsequences } from "./operation-mcp";
import { READ_ONLY, resource, writes } from "./operation-metadata";

/** Taking something out of a project, what is asked before it, and putting it
 * back. */

/** Undo again with the same receipt answers as the first time did. */
const PUT_BACK: McpConsequences = { destructiveHint: false, openWorldHint: false, idempotentHint: true };

const KIND = { type: "string", enum: ["map", "workflow", "dataset"] };
const RECEIPT = {
  type: "string",
  description:
    "Opaque. It names the thing, the project and the state of its place " +
    "there right after the removal, and is no permission.",
};

/** What a member change says of the things it took out. */
export const REMOVED_FILINGS_SCHEMA = {
  type: "object",
  properties: {
    undo: {
      type: "array",
      description:
        "One receipt for each map, workflow and dataset this change took " +
        "out of the project that the caller may put back: their own, while " +
        "they may add to the project. Send it to the undo operation. " +
        "What the caller may not put back has no entry, and a change that " +
        "takes nothing out answers an empty list.",
      items: {
        type: "object",
        properties: { kind: KIND, id: { type: "string" }, receipt: RECEIPT },
        required: ["kind", "id", "receipt"],
      },
    },
  },
  required: ["undo"],
};

const LABEL = { type: "object", properties: { name: { type: "string" }, sqlName: { type: "string" } }, required: ["name", "sqlName"] };

export const PROJECT_REMOVAL_PATHS = {
  "/api/projects/{id}/members/removal": {
    get: op(projectAccess({
      summary: "What taking something out of a project would do",
      description:
        "Ask before taking a map, workflow or dataset out of the project. " +
        "Whoever may take it out may ask: its owner, from any project it is " +
        "in, and the project's owner. Nothing changes. For a dataset, " +
        "`readers` lists the maps and workflows that use it and that the " +
        "caller can open. Nothing is said of others, not even that there " +
        "are some, so always tell the person that people who rely on the " +
        "project may no longer be able to open the thing. `complete` is " +
        "false where the check ran out of time, or a query in a map or " +
        "workflow the caller can open could not be read: the list may then " +
        "lack some. Taking out deletes nothing and " +
        "changes no owner: a dataset stays in its other projects, the " +
        "datasets of a map stay where they are, and the public link of a " +
        "published map keeps working.",
      tag: "Projects",
      tool: "preview_project_removal", mcp: LOCAL_READ,
      display: { verb: "Check what leaving the project {subject} would do", subject: { resource: "projects", argument: "id" } },
      effects: READ_ONLY,
      parameters: [
        pathParam("id", "Id of the project the thing is in."),
        { name: "kind", in: "query", required: true, schema: KIND, description: "What it is." },
        { name: "item", in: "query", required: true, schema: { type: "string" }, description: "Its id." },
      ],
      responses: { "200": jsonOk("#/components/schemas/ProjectRemovalPreview"), "400": ERROR_RESPONSE, "403": ERROR_RESPONSE },
    })),
  },
  "/api/projects/{id}/members/undo": {
    post: op(projectAccess({
      summary: "Undo a removal from a project",
      description:
        "Puts a map, workflow or dataset back into the project it was taken " +
        "out of, by the receipt the removal answered with. The right to add " +
        "it and the state of its place are checked in the same transaction " +
        "that puts it back. Editing the map or workflow in between does not " +
        "matter; once it was moved, to another project or there and back, " +
        "the receipt is refused with undo_unavailable and nothing changes. A " +
        "receipt sent again answers as the first time, while nothing has " +
        "changed since.",
      tag: "Projects",
      tool: "undo_project_removal", mcp: PUT_BACK,
      display: { verb: "Put an item back into the project {subject}", subject: { resource: "projects", argument: "id" } },
      effects: writes(resource("projects", "id")),
      parameters: [pathParam("id", "Id of the project the thing was taken out of.")],
      requestBody: {
        "x-byte-limit": 65_536,
        required: true,
        content: {
          "application/json": {
            schema: { type: "object", properties: { receipt: RECEIPT }, required: ["receipt"] },
            example: { receipt: "WyJtYXAiLCJtYXAtaWQiLCJwcm9qZWN0LWlkIiwxXQ" },
          },
        },
      },
      responses: { "200": jsonOk("#/components/schemas/ProjectRemovalUndone"), "400": ERROR_RESPONSE, "409": ERROR_RESPONSE },
    })),
  },
};

export const PROJECT_REMOVAL_SCHEMAS = {
  ProjectRemovalPreview: {
    type: "object",
    additionalProperties: false,
    required: ["item", "project", "readers", "complete", "canPutBack"],
    properties: {
      item: {
        type: "object",
        additionalProperties: false,
        required: ["kind", "id", "name", "owner"],
        properties: {
          kind: KIND, id: { type: "string" }, name: { type: "string" },
          owner: { anyOf: [LABEL, { type: "null" }] },
          editRevision: { type: "string", description: "Of a map or workflow: the revision to send with the removal, in `expectedRevisions`." },
          published: { type: "boolean", description: "Whether a map has a public page. It keeps working." },
        },
      },
      project: {
        type: "object",
        additionalProperties: false,
        required: ["id", "name"],
        properties: { id: { type: "string" }, name: { type: ["string", "null"], description: "Null for a project the caller is not in." } },
      },
      readers: {
        type: "array",
        description: "The maps and workflows that use the dataset and that the caller can open, maps first, each by name. Always empty for a map or workflow.",
        items: {
          type: "object",
          additionalProperties: false,
          required: ["kind", "id", "name"],
          properties: { kind: { type: "string", enum: ["map", "workflow"] }, id: { type: "string" }, name: { type: "string" }, published: { type: "boolean" } },
        },
      },
      complete: { type: "boolean", description: "False where the check ran out of time, or a query in a map or workflow the caller can open could not be read." },
      canPutBack: { type: "boolean", description: "Whether the caller may add the thing to this project again." },
    },
  },
  ProjectRemovalUndone: {
    allOf: [
      {
        type: "object",
        description: "What is in the project again.",
        properties: { kind: KIND, id: { type: "string" }, projectId: { type: "string" } },
        required: ["kind", "id", "projectId"],
      },
      DOCUMENT_RESULTS_SCHEMA,
    ],
  },
};
