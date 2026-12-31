/** A basis travels with the state displayed or accepted by the caller.
 * Transport never obtains one by rereading an already formed payload. */
export interface EditBasis { editRevision: string | null }
export const EDIT_REVISION_HEADER = "X-Edit-Revision";
/** The history step an undo or redo means. A drawn shape does not move the
 * map's revision, so for one the revision alone does not say which. */
export const HISTORY_STEP_HEADER = "X-History-Step";
/** The state of the drawing that was seen when a shape's step was meant. The
 * step alone does not say it: taken back and done again, it is the same. */
export const DRAWING_VERSION_HEADER = "X-Drawing-Version";

export function editHeaders(basis: EditBasis, initial?: HeadersInit): Headers {
  if (!basis.editRevision) throw new Error("Read this item before editing it.");
  const headers = new Headers(initial);
  headers.set(EDIT_REVISION_HEADER, basis.editRevision);
  return headers;
}

/** A revision has two halves: one that every edit renews, and one that every
 * change of the place renews. What lies between two revisions of one map or
 * workflow can so be told without a further read. Anything else that is not
 * equal counts as an edit. */
export const REVISION_HALF = 16;
export function changedBetween(from: string, to: string): { content: boolean; place: boolean } {
  if (from.length !== 2 * REVISION_HALF || to.length !== 2 * REVISION_HALF) return { content: from !== to, place: false };
  return { content: from.slice(0, REVISION_HALF) !== to.slice(0, REVISION_HALF), place: from.slice(REVISION_HALF) !== to.slice(REVISION_HALF) };
}

/** Preparatory callers may hold a basis before an operation declares its
 * request precondition. Never send an unknown tool property. External callers
 * keep ownership of their explicit arguments; this helper performs no I/O. */
export function declaredRevisionArguments(
  tool: { headerParams?: { name: string; argument: string }[] },
  args: Record<string, unknown>,
  basis: EditBasis,
): Record<string, unknown> {
  const parameter = tool.headerParams?.find((p) => p.name.toLowerCase() === EDIT_REVISION_HEADER.toLowerCase());
  return parameter ? { ...args, [parameter.argument]: basis.editRevision } : { ...args };
}
