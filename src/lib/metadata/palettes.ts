import { randomUUID } from "node:crypto";
import type { Database } from "better-sqlite3";
import { ApiError } from "@/lib/api/errors";
import { distinctName } from "@/lib/distinct-name";
import { metadataDb } from "./db";

/**
 * User-saved custom palettes: instance-global ramps that appear in every
 * map's picker beside the curated catalogue. Styles reference them by name
 * but bake resolved colors in at classification time, so deleting a palette
 * never breaks a map that used it.
 */

export interface CustomPaletteStop {
  /** #rrggbb */
  color: string;
  /** 0–1, non-decreasing across the stops. */
  position: number;
}

export interface CustomPalette {
  /** Stable id stored in styles — never collides with catalogue names. */
  name: string;
  label: string;
  stops: CustomPaletteStop[];
}

const MAX_STOPS = 16;
const MAX_LABEL = 60;

const SAVED_NAME = /^custom-[0-9a-f]{8}$/;

/** Why a palette payload is invalid, in one sentence — or null when fine. */
export function customPaletteProblem(value: unknown): string | null {
  if (!value || typeof value !== "object")
    return "Expected a palette object.";
  const p = value as Record<string, unknown>;
  if (p.name !== undefined && (typeof p.name !== "string" || !SAVED_NAME.test(p.name)))
    return "name must be the one the deleted palette had.";
  if (
    typeof p.label !== "string" ||
    p.label.trim().length === 0 ||
    p.label.trim().length > MAX_LABEL
  )
    return `label must be 1 to ${MAX_LABEL} characters.`;
  if (!Array.isArray(p.stops) || p.stops.length < 2 || p.stops.length > MAX_STOPS)
    return `stops must be 2 to ${MAX_STOPS} entries.`;
  let prev = -1;
  for (const s of p.stops) {
    const stop = s as Record<string, unknown>;
    if (!stop || typeof stop !== "object")
      return "Each stop must be an object.";
    if (
      typeof stop.color !== "string" ||
      !/^#[0-9a-fA-F]{6}$/.test(stop.color)
    )
      return "Each stop color must be a #rrggbb hex value.";
    if (
      typeof stop.position !== "number" ||
      !Number.isFinite(stop.position) ||
      stop.position < 0 ||
      stop.position > 1
    )
      return "Each stop position must be a number between 0 and 1.";
    if (stop.position < prev)
      return "Stop positions must not decrease.";
    prev = stop.position;
  }
  return null;
}

interface Row {
  name: string;
  label: string;
  stops: string;
}

function fromRow(row: Row): CustomPalette {
  return {
    name: row.name,
    label: row.label,
    stops: JSON.parse(row.stops) as CustomPaletteStop[],
  };
}

export function listCustomPalettes(
  db: Database = metadataDb(),
): CustomPalette[] {
  const rows = db
    .prepare(
      `SELECT name, label, stops FROM custom_palettes ORDER BY created_at`,
    )
    .all() as Row[];
  return rows.map(fromRow);
}

export function getCustomPalette(
  name: string,
  db: Database = metadataDb(),
): CustomPalette | null {
  const row = db
    .prepare(`SELECT name, label, stops FROM custom_palettes WHERE name = ?`)
    .get(name) as Row | undefined;
  return row ? fromRow(row) : null;
}

/** Persist a validated palette; the caller has already run
 * customPaletteProblem. Stops are stored sorted by position. A label another
 * saved palette has gets a number, since the label is all a person sees of
 * it. With the `name` of a deleted palette it is that one again, for the
 * layers that still name it. */
export function createCustomPalette(
  input: { label: string; stops: CustomPaletteStop[]; name?: string },
  db: Database = metadataDb(),
): CustomPalette {
  const stops = [...input.stops]
    .sort((a, b) => a.position - b.position)
    .map((s) => ({ color: s.color.toLowerCase(), position: s.position }));
  return db.transaction(() => {
    const there = input.name === undefined ? null : getCustomPalette(input.name, db);
    if (there) throw new ApiError("invalid_request", `The palette "${there.label}" is in the list already.`, 409);
    const name = input.name ?? `custom-${randomUUID().slice(0, 8)}`;
    const now = new Date().toISOString();
    const label = distinctName(input.label.trim(), listCustomPalettes(db).map((one) => one.label), MAX_LABEL);
    db.prepare(
      `INSERT INTO custom_palettes (name, label, stops, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?)`,
    ).run(name, label, JSON.stringify(stops), now, now);
    return { name, label, stops };
  }).immediate();
}

export function deleteCustomPalette(
  name: string,
  db: Database = metadataDb(),
): boolean {
  const info = db
    .prepare(`DELETE FROM custom_palettes WHERE name = ?`)
    .run(name);
  return info.changes > 0;
}
