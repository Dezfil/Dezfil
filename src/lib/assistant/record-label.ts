import type { OperationDisplay, ProductResource } from "@/lib/api/operation-metadata";
import { valuesAt } from "./action-metadata";

/**
 * The record's words for one action, composed on the server when the
 * action happens from the operation's declared display, so no pane
 * keeps a list of operations and a later rename or deletion cannot
 * change what was recorded. `{subject}` takes the subject's display
 * name when the call, its response or an earlier read carried one, its
 * identity otherwise, where a person can read that: a dataset's name, a
 * template's. A made-up id says nothing to anybody and is left out; the
 * action's inputs keep it. `{arg.key}` takes an argument's value; a
 * placeholder nothing fills leaves the sentence without it.
 */

export interface RecordedSubject { resource: ProductResource; id?: string; name?: string }

const text = (value: unknown): string | undefined =>
  typeof value === "string" && value.trim() ? value : typeof value === "number" ? String(value) : undefined;

export function recordedSubject(display: OperationDisplay, args: Record<string, unknown>, body?: unknown): RecordedSubject | undefined {
  const declared = display.subject;
  if (!declared) return undefined;
  const id = declared.argument ? text(args[declared.argument]) : declared.result ? text(valuesAt(body, declared.result)[0]) : undefined;
  const paths = declared.name === undefined ? [] : typeof declared.name === "string" ? [declared.name] : [...declared.name];
  let name: string | undefined;
  for (const path of paths) {
    name = text(valuesAt(body, path)[0]) ?? text(args[path]);
    if (name) break;
  }
  if (id === undefined && name === undefined) return { resource: declared.resource };
  return { resource: declared.resource, ...(id !== undefined ? { id } : {}), ...(name !== undefined ? { name } : {}) };
}

const MADE_UP = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** An id that a person can read, or nothing for a made-up one. */
export const readable = (id: string | undefined) => (id && !MADE_UP.test(id) ? id : undefined);

/** What the lines of the operations begin with, and the same as something
 * still to do. */
const TO_DO: Record<string, string> = {
  Added: "Add", Arranged: "Arrange", Brought: "Bring", Cancelled: "Cancel", Changed: "Change", Check: "Check", Checked: "Check", Cleared: "Clear",
  Colored: "Color", Computed: "Compute", Continued: "Continue", Copied: "Copy", Created: "Create", Deleted: "Delete", Discarded: "Discard",
  Duplicated: "Duplicate", Edited: "Edit", Exported: "Export", Fetched: "Fetch", Gave: "Give", Imported: "Import", Inspected: "Inspect",
  Invited: "Invite", Issued: "Issue", Left: "Leave", Listed: "List", Looked: "Look", Moved: "Move", Planned: "Plan", Previewed: "Preview",
  Published: "Publish", Put: "Put", Ran: "Run", Reached: "Reach", Read: "Read", Redid: "Redo", Refreshed: "Refresh", Removed: "Remove",
  Rendered: "Render", Requested: "Request", Revoked: "Revoke", Sanitized: "Sanitize", Saved: "Save", Searched: "Search", Set: "Set",
  Signed: "Sign", Started: "Start", Tested: "Test", Transferred: "Transfer", Undid: "Undo", Unpublished: "Unpublish", Updated: "Update",
  Uploaded: "Upload",
};
/** Whether a line can be told as something still to do. */
export const canBeToDo = (line: string): boolean => Object.hasOwn(TO_DO, line.split(" ", 1)[0]);
/** The line of an action that was not done, or that nobody knows of: "Delete
 * the layer Parks". "Deleted" would tell of a thing that did not happen. */
export const toDo = (line: string): string => line.replace(/^\S+/, (first) => (Object.hasOwn(TO_DO, first) ? TO_DO[first] : first));

export function composeLabel(display: OperationDisplay, args: Record<string, unknown>, subject?: RecordedSubject, verb: string = display.verb): string {
  const filled = verb
    .replace(/\{subject\}/g, () => subject?.name ?? readable(subject?.id) ?? "")
    .replace(/\{arg\.([A-Za-z0-9_]+)\}/g, (_, key: string) => text(args[key]) ?? "");
  return filled.replace(/\s{2,}/g, " ").trim();
}
