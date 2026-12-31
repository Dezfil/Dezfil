import { DOCUMENT_RESULTS_SCHEMA } from "./openapi-document-facts";
import { ERROR_RESPONSE, jsonOk, op, pathParam } from "./openapi-helpers";
import { projectAccess } from "./openapi-project-access";
import type { McpConsequences } from "./operation-mcp";
import { resource, writes } from "./operation-metadata";

/** Taking something out of a project, and putting it back. */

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

export const PROJECT_REMOVAL_PATHS = {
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
