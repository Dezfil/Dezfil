/** Where an answer holds the things themselves. */
const HOLDERS = ["map", "maps", "layer", "layers", "recipe", "recipes", "workflows", "project", "projects", "connection", "connections", "members", "users", "tokens"];

/**
 * Notes what the things in an answer are called, by their ids. Much of what a
 * turn does names its subject by the id alone ("list the layers of this map"),
 * and the record of it is for a person: it says the name that the turn has
 * read anyway, on the page it was asked from or in an answer before.
 */
export function noteNames(names: Map<string, string>, value: unknown): void {
  if (Array.isArray(value)) { for (const item of value) noteNames(names, item); return; }
  if (value === null || typeof value !== "object") return;
  const body = value as Record<string, unknown>;
  if (typeof body.id === "string" && typeof body.name === "string" && body.name.trim() !== "") names.set(body.id, body.name);
  for (const holder of HOLDERS) if (typeof body[holder] === "object") noteNames(names, body[holder]);
}
