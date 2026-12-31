import { noLongerAvailable } from "../document-states/no-longer-available";
import { NO_LONGER_AVAILABLE } from "../failure-copy";
import { failureFacts, saysNotFound, type FailureFacts } from "../read-failure";
import type { PersonLabel, ProjectPersonWire } from "./people";
import { readPeople, removePerson, setRole, transferProject } from "./share-client";
import { namesWithMore, type MemberRole } from "./share-model";

/**
 * The owner's changes to a project's people, each sent and followed to what
 * became of it. A refusal is the server's to explain. Where the server broke
 * or its answer got lost, the change may have been stored all the same, so
 * the people are read again before anything is said of it.
 */

export type ShareAct =
  | { kind: "add" | "role" | "restore"; person: PersonLabel; role: MemberRole }
  | { kind: "remove"; person: PersonLabel }
  | { kind: "transfer"; person: PersonLabel };

export type Outcome =
  /** Stored. The people as they are now, except after a hand-over: its
   * former owner is no longer told of all of them. */
  | { is: "done"; people: ProjectPersonWire[] | null }
  /** Not stored, and why. `ended`: the reader no longer owns the project. */
  | { is: "refused"; why: string; ended: boolean; people?: ProjectPersonWire[] }
  /** Nobody can tell from here. */
  | { is: "unknown"; ended: boolean };

const SERVER_BROKE = "The server had a problem. Try again.";

function send(projectId: string, act: ShareAct): Promise<ProjectPersonWire[] | null> {
  const { sqlName } = act.person;
  if (act.kind === "transfer") return transferProject(projectId, sqlName).then(() => null);
  return act.kind === "remove" ? removePerson(projectId, sqlName) : setRole(projectId, sqlName, act.role);
}

/** Whether the people, as they were read, hold what the act asked for. */
function stored(act: ShareAct, people: readonly ProjectPersonWire[]): boolean {
  const now = people.find((p) => p.sqlName === act.person.sqlName);
  if (act.kind === "remove") return !now;
  return now?.role === (act.kind === "transfer" ? "owner" : act.role);
}

/** The server's own words for a refusal it meant, whatever its status. An
 * answer without them, or with the words for "something broke", means none. */
export function meantWords(facts: FailureFacts | undefined): string | null {
  return facts && facts.code !== "internal" ? facts.words : null;
}

/** Whether an answer settles that nothing was stored: the app refused, in its
 * own words. */
export const refusedOutright = (facts: FailureFacts | undefined): boolean =>
  !!facts && facts.words !== null && facts.status !== null && facts.status >= 400 && facts.status < 500;

/** Send a change and find out what became of it. `me` is the reader, who
 * reads all of a project's people only while they own it: anybody else is
 * told of its owner and themselves alone, and somebody missing there says
 * nothing. */
export async function carryOut(projectId: string, act: ShareAct, me: string | null): Promise<Outcome> {
  let facts: FailureFacts | undefined;
  try {
    return { is: "done", people: await send(projectId, act) };
  } catch (cause) {
    facts = failureFacts(cause);
  }
  if (refusedOutright(facts)) {
    // Beside a person's name "this" would be the person.
    const why = facts!.words === NO_LONGER_AVAILABLE ? `${noLongerAvailable("project")}.` : facts!.words!;
    return { is: "refused", why, ended: saysNotFound(facts) || facts!.code === "forbidden" };
  }
  let people: ProjectPersonWire[];
  try {
    people = await readPeople(projectId);
  } catch (cause) {
    return { is: "unknown", ended: saysNotFound(failureFacts(cause)) };
  }
  if (act.kind === "transfer" && stored(act, people)) return { is: "done", people: null };
  if (!people.some((p) => p.role === "owner" && p.sqlName === me)) return { is: "unknown", ended: me !== null };
  if (stored(act, people)) return { is: "done", people };
  return { is: "refused", why: meantWords(facts) ?? SERVER_BROKE, ended: false, people };
}

const notAdded = (people: readonly PersonLabel[]) =>
  `${namesWithMore(people.map((p) => p.name))} ${people.length === 1 ? "wasn’t" : "weren’t"} added.`;

/** What this press did not do. `untried` are the people an adding did not get
 * to after the one it stopped at. */
function notDone(act: ShareAct, untried: readonly PersonLabel[]): string {
  const { name } = act.person;
  switch (act.kind) {
    case "add":
      return notAdded([act.person, ...untried]);
    case "role":
      return `${name}’s role wasn’t changed.`;
    case "remove":
      return `${name} wasn’t removed.`;
    case "restore":
      return `${name} wasn’t put back.`;
    case "transfer":
      return "The project wasn’t handed over.";
  }
}

const UNCONFIRMED = {
  add: (name: string) => `${name} was added`,
  role: (name: string) => `${name}’s role was changed`,
  remove: (name: string) => `${name} was removed`,
  restore: (name: string) => `${name} was put back`,
  transfer: () => "the project was handed over",
};

/** What the note says of a change that did not go through, or of which that
 * cannot be told: first what did not happen, then why. */
export function noteOf(
  act: ShareAct,
  outcome: Exclude<Outcome, { is: "done" }>,
  untried: readonly PersonLabel[] = [],
): { text: string; reload: boolean } {
  if (outcome.is === "refused") return { text: `${notDone(act, untried)} ${outcome.why}`, reload: outcome.ended };
  const says = [`Couldn’t confirm that ${UNCONFIRMED[act.kind](act.person.name)}.`];
  if (untried.length > 0) says.push(notAdded(untried));
  says.push(outcome.ended ? "You are no longer the owner of this project." : "Check your connection, then try again.");
  return { text: says.join(" "), reload: outcome.ended };
}
