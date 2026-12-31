import { kindWord } from "@/lib/kind-word";
import { ApiError } from "@/lib/api/errors";
import { mapSubject, projectSubject, workflowSubject } from "@/lib/api/confirmation-subjects";
import type { RemovalPreview } from "@/lib/project-removal";
import type { ToolDef } from "@/lib/tools/tools";
import { valuesAt, type ResolvedConfirmation } from "./action-metadata";
import { shortWords } from "./short-words";
import { subjectName, type BareName } from "./subject-name";

/**
 * The question before the assistant ends something's place in a project,
 * which ends the access other people have through it.
 *
 * What a change ends is not what it is called: a map or workflow is in one
 * project at most, so adding it to another one takes it out as well. So where
 * each thing is now is asked first, and the question is made of the same look
 * at a removal that the page shows, as far as the person can open it. It is
 * asked again when they agree, since the wait can be long.
 */

/** One thing that leaves a project. */
export interface Ending {
  kind: "map" | "workflow" | "dataset";
  id: string;
  projectId: string;
  /** It goes into another project, by an addition. */
  moves: boolean;
}
type Get = (path: string) => Promise<Response>;

/** How many things and how many readers one question names. */
const NAMED = 8;
const KINDS = {
  map: { add: "addMaps", remove: "removeMaps", path: "/api/maps/", place: "projectId" },
  workflow: { add: "addRecipes", remove: "removeRecipes", path: "/api/recipes/", place: "recipe.projectId" },
  dataset: { add: null, remove: "removeTables", path: "/api/tables/", place: null },
} as const;
const idsOf = (value: unknown): string[] => (Array.isArray(value) ? [...new Set(value.filter((id): id is string => typeof id === "string" && id !== ""))] : []);
const pathOf = (kind: Ending["kind"], id: string) => KINDS[kind].path + encodeURIComponent(id);

/** What the call takes out of which project. A value that is no list is the
 * operation's own to refuse, and so is a thing that is not there. */
export async function endingsOf(tool: ToolDef, args: Record<string, unknown>, get: Get): Promise<Ending[]> {
  const inside = tool.compoundRevisionPath === "members";
  const change = (inside ? args.members : args) as Record<string, unknown> | null | undefined;
  const into = inside ? null : String(args.id ?? "");
  if (!change || typeof change !== "object") return [];
  const found: Ending[] = [];
  for (const kind of ["map", "workflow", "dataset"] as const) {
    const { add, remove, place } = KINDS[kind];
    if (into !== null) for (const id of idsOf(change[remove])) found.push({ kind, id, projectId: into, moves: false });
    if (add) for (const id of idsOf(change[add])) {
      const response = await get(pathOf(kind, id));
      if (response.status === 404) continue;
      // Not knowing where it is, nobody can say what the change ends.
      if (!response.ok) throw new ApiError("internal", `Where this ${kindWord(kind)} is filed could not be read, so nothing was asked or started.`, 502);
      const now = valuesAt(await response.json(), place!)[0];
      if (typeof now === "string" && now !== into) found.push({ kind, id, projectId: now, moves: true });
    }
  }
  return found;
}

/** Refuses an approved change that would end something else by now than what
 * the question said. */
export async function requireSameEndings(tool: ToolDef, args: Record<string, unknown>, asked: readonly (Ending & { name?: string })[], get: Get): Promise<void> {
  const keyOf = ({ kind, id, projectId, moves }: Ending) => JSON.stringify([kind, id, projectId, moves]);
  const now = new Set((await endingsOf(tool, args, get)).map(keyOf)), then = new Set(asked.map(keyOf));
  const other = asked.find((ending) => !now.has(keyOf(ending)));
  if (!other && [...now].every((key) => then.has(key))) return;
  throw new ApiError("assistant_target_renamed", `${other?.name ?? "Something in this change"} was moved after this was asked, so nothing ran. Send a new message.`, 409);
}

/** Names in a sentence, the first few of them and how many more. */
function listed(names: readonly string[]): string {
  const more = names.length - NAMED, said = more > 0 ? [...names.slice(0, NAMED), `${more} more`] : [...names];
  return said.length < 2 ? said.join("") : `${said.slice(0, -1).join(", ")} and ${said.at(-1)}`;
}

/** The words of the question, the names in it that stood without an id, and
 * what leaves which project by name. */
export async function removalQuestion(tool: ToolDef, args: Record<string, unknown>, endings: readonly Ending[], get: Get): Promise<{ words: ResolvedConfirmation; bareNames: BareName[]; endings: (Ending & { name: string })[] }> {
  const bareNames: BareName[] = [];
  const read = async (path: string): Promise<unknown> => {
    const response = await get(path).catch(() => null);
    return response?.ok ? await response.json() : undefined;
  };
  const called = async (subject: typeof projectSubject, id: string, name: string) => {
    const path = subject.path!.replace("{id}", encodeURIComponent(id));
    const { text, bare } = await subjectName(subject, { id, name, path, read: null }, null, read);
    bareNames.push(...bare);
    return text;
  };
  const datasetCalled = async (id: string) => {
    const path = pathOf("dataset", id), name = valuesAt(await read(path), "qualifiedName")[0];
    if (typeof name !== "string" || name === "") return id;
    if (shortWords(name) !== name) return `${shortWords(name)} (${id})`;
    bareNames.push({ name, path, at: "qualifiedName" });
    return name;
  };

  const projects = new Map<string, string>();
  const named: (Ending & { name: string; preview?: RemovalPreview })[] = [];
  for (const ending of endings.slice(0, NAMED)) {
    const query = new URLSearchParams({ kind: ending.kind, item: ending.id });
    const preview = await read(`/api/projects/${encodeURIComponent(ending.projectId)}/members/removal?${query}`) as RemovalPreview | undefined;
    if (!projects.has(ending.projectId)) {
      const name = preview ? preview.project.name : valuesAt(await read(`/api/projects/${encodeURIComponent(ending.projectId)}`), "name")[0];
      projects.set(ending.projectId, typeof name === "string" ? await called(projectSubject, ending.projectId, name)
        : ending.moves || preview ? "a project you’re not in" : ending.projectId);
    }
    const name = !preview ? ending.id : ending.kind === "dataset" ? await datasetCalled(ending.id)
      : await called(ending.kind === "map" ? mapSubject : workflowSubject, ending.id, preview.item.name);
    named.push({ ...ending, name, preview });
  }

  const creates = tool.compoundRevisionPath === "members";
  const into = creates ? shortWords(String(args.name ?? "")) : null;
  // Where it goes is told apart like what it leaves: agreeing to a name alone
  // could put it into another project of that name, with other people in it.
  const id = String(args.id), moving = named.filter((ending) => ending.moves);
  const target = creates || moving.length === 0 ? null : valuesAt(await read(`/api/projects/${encodeURIComponent(id)}`), "name")[0];
  const goesTo = typeof target === "string" ? await called(projectSubject, id, target) : "the project";
  const places = [...new Set(endings.map((ending) => ending.projectId))];
  const one = endings.length === 1, from = places.length === 1 ? projects.get(places[0])! : "the projects they are in";
  const what = one ? named[0].name : `${endings.length} items`;
  const rest = endings.length - named.length;
  const readers = named.filter((ending) => (ending.preview?.readers.length ?? 0) > 0);
  const unsure = rest > 0 && endings.slice(NAMED).some((ending) => ending.kind === "dataset") || named.some((ending) => ending.preview?.complete === false);
  const words: ResolvedConfirmation = {
    target: creates ? `Create ${into} and take ${what} out of ${from}?` : `Take ${what} out of ${from}?`,
    button: tool.confirmation!.button,
    consequence: [
      ...(one ? [] : [`They are ${listed([...named.map(({ name }) => name), ...Array.from({ length: rest }, () => "")])}.`]),
      ...(!creates && moving.length ? [`${one ? "It moves" : moving.length === endings.length ? "They move" : `${listed(moving.map(({ name }) => name))} ${moving.length === 1 ? "moves" : "move"}`} to ${goesTo}.`] : []),
      `People who rely on ${places.length > 1 ? "these projects" : creates || moving.length ? from : "this project"} may no longer be able to open ${one ? "it" : "them"}. Nothing is deleted.`,
      ...readers.map(({ name, preview }) => `Maps and workflows you can open that use ${one ? "it" : name}: ${listed(preview!.readers.map((reader) => shortWords(reader.name)))}.`),
      ...(unsure ? [readers.length ? "This list may be incomplete." : "The check for what uses it may be incomplete."] : []),
    ].join(" "),
  };
  return { words, bareNames, endings: named.map(({ preview, ...ending }) => { void preview; return ending; }).concat(endings.slice(NAMED).map((ending) => ({ ...ending, name: ending.id }))) };
}
