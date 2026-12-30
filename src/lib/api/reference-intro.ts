/** What the API page says before its calls. The long introduction stays in
 * the description that programs read; a person gets two sentences, who may do
 * what, and the exceptions to it. */
export const REFERENCE_LEAD =
  "Everything the app does, a script can do with these calls. " +
  "Send an API token with each one: it can do what you can do, and no more.";

export interface PermissionRow {
  act: string;
  viewer: boolean;
  editor: boolean;
  /** Whoever owns the map, workflow or dataset itself. */
  owner: boolean;
}

export const PERMISSIONS: readonly PermissionRow[] = [
  { act: "Open and query what is in a project", viewer: true, editor: true, owner: true },
  { act: "Change its maps and workflows, run its workflows", viewer: false, editor: true, owner: true },
  { act: "Change or refresh a dataset", viewer: false, editor: false, owner: true },
  { act: "Publish or delete", viewer: false, editor: false, owner: true },
];

export const REFERENCE_EXCEPTIONS =
  "“Owner” is whoever owns the map, workflow or dataset, whatever their role in the project. " +
  "A project’s owner can also change and run the maps and workflows in it, and decides who is in the project. " +
  "What belongs to a deactivated account can be opened and run, but not changed. " +
  "Admins get no extra access to other people’s work. " +
  "Revisions, limits and refusals are in the HTTP API guide.";
