import { STORAGE_NOTES, type StorageContract } from "./openapi-storage";
import type { OutputAdaptation } from "@/lib/tools/output-schema";
import type { McpConsequences } from "./operation-mcp";
import type { AssistantPage, ConfirmationWords, OperationDisplay, OperationEffects } from "./operation-metadata";

/** Shared operation envelopes; route-specific contracts stay in their modules. */
export const ERROR_RESPONSE = {
  description: "Error with a machine-readable code and human message.",
  content: {
    "application/json": {
      schema: { $ref: "#/components/schemas/Error" },
    },
  },
};

export function op(config: {
  summary: string;
  storage?: StorageContract;
  description?: string;
  tag: string;
  /** Curated agent-tool name for this operation (spec the tool set is
   * derived from this document and never diverges from it). `false` excludes
   * the operation from the tool set — deliberate, and test-enforced. */
  tool: string | false;
  /**
   * The assistant must obtain explicit user confirmation before calling
   * (destructive or exposure-changing operations). Advisory for MCP clients.
   *
   * `"when_wide"` is the case draws out: one control whose blast radius
   * depends on what it is aimed at. Re-running a step that carries dependents
   * is wide; the same request aimed at a step nothing reads carries only
   * itself and is not. The operation says which by answering its own plan
   * first, so a caller knows before it commits rather than after.
   *
   * `"when_address"` asks only for a call that gives an address the
   * operation contacts (the effects' `givenAddress`): the rest of what it
   * does needs no word.
   *
   * `"when_removing"` asks only for a change that takes something out of a
   * project, which ends other people's access to it: by a remove, or by an
   * add that moves a map or workflow out of the project it is in.
   */
  confirm?: boolean | "when_wide" | "when_address" | "when_removing";
  effects: OperationEffects;
  mcp?: McpConsequences;
  toolOutput?: Omit<OutputAdaptation, "envelope">;
  confirmation?: ConfirmationWords;
  /** The record's words for a call. Required on every
   * operation that generates a tool; a tool-excluded operation needs none. */
  display?: OperationDisplay;
  /** The pages whose default offer holds this operation (item
   * 6); absent, the tag's default applies. Never widens admission. */
  relevance?: readonly AssistantPage[];
  toolInput?: { closed?: boolean; multipart?: { field: string; filename: string; content: string } };
  requestBody?: unknown;
  responses: Record<string, unknown>;
  parameters?: unknown[];
}) {
  const bound = (config.requestBody as { "x-byte-limit"?: number } | undefined)?.["x-byte-limit"];
  const code = (config.requestBody as { "x-byte-error"?: string } | undefined)?.["x-byte-error"] ?? "request_body_too_large";
  const admission = bound && !config.description?.includes(`At most ${bound.toLocaleString("en-US")} wire bytes`) ? `At most ${bound.toLocaleString("en-US")} wire bytes; a larger body is refused with \`${code}\` before JSON parsing. ` : "";
  // A body with a byte limit states the code a larger one is refused with,
  // the shared one included, so a reader never has to know the default.
  const requestBody = bound ? { ...config.requestBody as object, "x-byte-error": code } : config.requestBody;
  return {
    summary: config.summary,
    description: admission + (config.storage ? STORAGE_NOTES[config.storage] : "") + (config.description ?? ""),
    ...(config.storage ? { "x-storage": config.storage } : {}),
    tags: [config.tag],
    "x-tool": config.tool,
    ...(config.toolInput ? { "x-tool-input": config.toolInput } : {}),
    "x-effects": config.effects,
    ...(config.mcp ? { "x-mcp": config.mcp } : {}),
    ...(config.tool !== false ? { "x-tool-output": { envelope: "result-history" as const, ...config.toolOutput } } : {}),
    ...(config.confirmation ? { "x-confirmation": config.confirmation } : {}),
    ...(config.display ? { "x-display": config.display } : {}),
    ...(config.relevance ? { "x-relevance": config.relevance } : {}),
    ...(config.confirm ? { "x-confirm": config.confirm } : {}),
    ...(config.parameters ? { parameters: config.parameters } : {}),
    ...(requestBody ? { requestBody } : {}),
    responses: { ...(config.storage && config.storage !== "tiles" ? { "507": ERROR_RESPONSE, ...(config.storage !== "recovery" ? { "409": ERROR_RESPONSE } : {}) } : {}), ...config.responses, ...(bound ? { "413": ERROR_RESPONSE } : {}), default: ERROR_RESPONSE },
  };
}

export const jsonOk = (ref: string, description = "Success.") => ({
  description,
  content: { "application/json": { schema: { $ref: ref } } },
});

export const pathParam = (name: string, description: string) => ({
  name,
  in: "path",
  required: true,
  schema: { type: "string" },
  description,
});

