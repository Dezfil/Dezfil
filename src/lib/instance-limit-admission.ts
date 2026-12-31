import type { Database } from "better-sqlite3";
import { ApiError } from "./api/errors";
import { instanceCounts, type InstanceCounts } from "./instance-limits";
import { countLimitValues } from "./settings/instance-limit-values";
import { serverAdvice, settingRemedy } from "./settings/remedy";

const KEYS = { maps: "mapsLimit", projects: "projectsLimit", people: "peopleLimit" } as const;
/** What makes room, where the person who runs the server is told. An account
 * is deleted from its row only once it is deactivated. */
const ROOM = { maps: "Delete one", projects: "Delete one", people: "Deactivate an account that is no longer needed and delete it" } as const;
const SINGULAR = { maps: "map", projects: "project", people: "person" } as const;

/** The immediate outer transaction must hold admission through the insert.
 * Resolving from its database snapshot also observes another writer's settings. */
export function admitInstanceCreation(kind: keyof InstanceCounts, db: Database): void {
  if (!db.inTransaction) throw new Error("Instance creation admission requires a write transaction.");
  checkInstanceCreationLimit(kind, db);
}

/** An advisory read before expensive preparation. Creation must still call
 * admitInstanceCreation inside its immediate outer transaction. */
export function checkInstanceCreationLimit(kind: keyof InstanceCounts, db: Database): void {
  const limit = countLimitValues(db)[kind];
  if (limit === 0) return;
  const count = instanceCounts(db)[kind];
  if (count < limit) return;
  const key = KEYS[kind];
  const noun = limit === 1 ? SINGULAR[kind] : kind;
  throw new ApiError("instance_limit_reached",
    `This instance holds its limit of ${limit} ${noun}. ${serverAdvice(`${ROOM[kind]}, or raise the limit. `, "")}${settingRemedy(key)}`,
    409, { key, limit, count });
}
