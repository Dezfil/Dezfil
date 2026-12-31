import { fieldIntent } from "../document-sequence";

type Member = (before: unknown, after: unknown) => (accepted: unknown) => unknown;
type RecordValue = Record<string, unknown>;

/** One setting is stored as it was chosen: half of a color, or a widget's
 * new sum over its old field, is nothing anybody set. */
const whole: Member = (before, after) => (JSON.stringify(before) === JSON.stringify(after) ? (accepted) => accepted : () => after);
const each: Member = (before, after) => fieldIntent(before, after, whole);

/** The stored fields that hold several settings, each of them by itself.
 * Any other field is one. */
const PARTS: Readonly<Record<string, Member>> = {
  style: (before, after) => fieldIntent(before, after, (was, is, key) => (key === "label" ? each : whole)(was, is)),
  viz: each,
  widgets: each,
  basemapLayers: each,
  legendAttrs: each,
  legendLabelsByKey: each,
};

/** What a gesture set, taken off the whole fields it hands over: the settings
 * that differ from those it was made on. Written over whatever is stored by
 * then, so what else the page shows and has not saved is not sent along. */
export function settingIntent<T extends object>(before: T | null | undefined, patch: Record<string, unknown>): (accepted: T | null) => Record<string, unknown> {
  const entries = Object.entries(patch).map(([key, value]) => [key, (PARTS[key] ?? whole)((before as RecordValue | null)?.[key], value)] as const);
  return (accepted) => Object.fromEntries(entries.map(([key, apply]) => [key, apply((accepted as RecordValue | null)?.[key])]));
}
