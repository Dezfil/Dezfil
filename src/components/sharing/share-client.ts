import { editHeaders, type EditBasis } from "@/lib/edit-basis";
import { listIn, readJson } from "../read-failure";
import type { PersonLabel, ProjectPersonWire } from "./people";
import type { MemberRole } from "./share-model";

/**
 * The share dialog's calls: the directory search, a project's people, and
 * the owner's changes to them, each answered with the API's own words when
 * it refuses. The dialog is thin over these, as every surface is over the
 * API.
 */

const call = <T>(path: string, init: RequestInit | undefined, doing: string): Promise<T> =>
  readJson<T>(doing, path, { cache: "no-store", ...init });

/** The project's people out of an answer. One without them is no answer: it
 * is never taken for a project without people. */
const peopleIn = async (answer: Promise<unknown>) => listIn<ProjectPersonWire>(await answer, "people");

const json = (method: string, body?: unknown): RequestInit => ({
  method,
  headers: { "content-type": "application/json" },
  ...(body === undefined ? {} : { body: JSON.stringify(body) }),
});

const peoplePath = (projectId: string) => `/api/projects/${encodeURIComponent(projectId)}/people`;
const personPath = (projectId: string, sqlName: string) =>
  `${peoplePath(projectId)}/${encodeURIComponent(sqlName)}`;

/** Active people other than oneself, by any part of their name or their
 * exact email. */
export async function findPeople(query: string): Promise<PersonLabel[]> {
  const body = await call<{ accounts: PersonLabel[] }>(
    `/api/accounts/search?q=${encodeURIComponent(query)}`,
    undefined,
    "search for people",
  );
  return body.accounts;
}

export function readPeople(projectId: string): Promise<ProjectPersonWire[]> {
  return peopleIn(call(peoplePath(projectId), undefined, "read the project's people"));
}

/** Give a person a role on the project, adding them or changing it. */
export function setRole(projectId: string, sqlName: string, role: MemberRole): Promise<ProjectPersonWire[]> {
  return peopleIn(call(personPath(projectId, sqlName), json("PUT", { role }), "change the project's people"));
}

export function removePerson(projectId: string, sqlName: string): Promise<ProjectPersonWire[]> {
  return peopleIn(call(personPath(projectId, sqlName), json("DELETE"), "change the project's people"));
}

/** Make one of the project's members its owner. */
export async function transferProject(projectId: string, sqlName: string): Promise<void> {
  await call<unknown>(`/api/projects/${encodeURIComponent(projectId)}/transfer`, json("POST", { to: sqlName }), "hand the project over");
}

/** The caller owns the displayed basis, including while a recipient is picked. */
export async function transferDocument(kind: "map" | "workflow", item: EditBasis & { id: string }, sqlName: string): Promise<unknown> {
  const init = json("POST", { to: sqlName });
  return call(`/api/${kind === "map" ? "maps" : "recipes"}/${encodeURIComponent(item.id)}/transfer`,
    { ...init, headers: editHeaders(item, init.headers) }, "hand the item over");
}
