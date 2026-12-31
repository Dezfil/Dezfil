import { ApiError } from "@/lib/api/errors";
import type { ProductResource } from "@/lib/api/operation-metadata";
import type { ToolDef } from "@/lib/tools/tools";

const NOUNS: Partial<Record<ProductResource, string>> = {
  maps: "map", layers: "layer", tables: "table", recipes: "workflow", projects: "project", connections: "connection",
  accounts: "account", palettes: "palette", basemaps: "basemap style", templates: "template",
};

/**
 * What a call would ask about is not there for this person. It is answered
 * and not asked: agreeing to it could only end in the same refusal. Whether
 * it was deleted, never was or is hidden from them is one answer, since the
 * read does not say which.
 */
export class SubjectNotThere extends ApiError {
  /** `node`: the call names a node of it as well, and that may be what is missing. */
  constructor(tool: ToolDef, node = false) {
    const { subject } = tool.display, about = tool.confirmation?.subject.argument;
    const noun = about === "stepId" ? "node" : (subject?.argument === about && subject && NOUNS[subject.resource]) || "item";
    super("not_found", `There is no such ${noun}${node ? " or node" : ""}, or you cannot open it. It may have been deleted already. Nothing was changed.`, 404);
  }
}
