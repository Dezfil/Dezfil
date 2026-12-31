import { ApiError } from "@/lib/api/errors";
import type { ProductResource } from "@/lib/api/operation-metadata";
import type { ToolDef } from "@/lib/tools/tools";
import { readable } from "./record-label";

const NOUNS: Partial<Record<ProductResource, string>> = {
  maps: "map", layers: "layer", tables: "table", recipes: "workflow", projects: "project", connections: "connection",
  accounts: "account", palettes: "palette", basemaps: "basemap style", templates: "template",
};

/** What a call's question is about, by its plain word. */
function nounOf(tool: ToolDef): string {
  const { subject } = tool.display, about = tool.confirmation?.subject.argument;
  return about === "stepId" ? "node" : (subject?.argument === about && subject && NOUNS[subject.resource]) || "item";
}

/**
 * What a call would ask about is not there for this person. It is answered
 * and not asked: agreeing to it could only end in the same refusal. Whether
 * it was deleted, never was or is hidden from them is one answer, since the
 * read does not say which.
 */
export class SubjectNotThere extends ApiError {
  /** `node`: the call names a node of it as well, and that may be what is missing. */
  constructor(tool: ToolDef, node = false) {
    super("not_found", `There is no such ${nounOf(tool)}${node ? " or node" : ""}, or you cannot open it. It may have been deleted already. Nothing was changed.`, 404);
  }
}

/** The record's line for such a call: what the question would have asked.
 * The action's own line tells of a thing done, and nothing was. Null where
 * the question names more than the thing. */
export function wantedLine(tool: ToolDef, args: Record<string, unknown>, known: (id: string) => string | undefined): string | null {
  const words = tool.confirmation;
  if (!words) return null;
  const id = String(args[words.subject.argument] ?? "");
  const line = words.target.replace(/\{target\}/g, () => known(id) ?? readable(id) ?? `the ${nounOf(tool)}`).replace(/\?\s*$/, "");
  return /\{\w+\}/.test(line) ? null : line;
}
