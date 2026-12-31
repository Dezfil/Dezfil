import { largeBodyText } from "@/lib/api/json-body";
import { ApiError } from "@/lib/api/errors";
import type { PublishedTheme, ViewerControls } from "@/lib/metadata/maps";
import type { PublishSettings } from "./publish-service";

const CONTROL_KEYS = ["tilt", "fit", "tooltips", "tooltipButton", "basemap", "coords"] as const;
/** The light and dark button that published pages once had. Programs that send
 * the whole set still name it: it is checked as the others are, and left out. */
const RETIRED_CONTROL = "theme";

function invalid(message: string): never {
  throw new ApiError("invalid_request", message, 400);
}

/** What a request's body states, or null where it brings none. */
async function statedFields(request: Request): Promise<Record<string, unknown> | null> {
  const text = (await largeBodyText(request)).trim();
  if (!text) return null;
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch (error) {
    if (error instanceof ApiError) throw error;
    invalid("The request body must be JSON.");
  }
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    invalid("The request body must be a JSON object.");
  }
  return body as Record<string, unknown>;
}

/**
 * The optional publish body. Empty and bodyless requests stay valid —
 * callers from before either feature publish with no body at all. A
 * body that is present must be a JSON object, and any field it states
 * must be well-formed; anything else answers the documented code, never
 * a 500 and never a silent publish.
 *
 * The two settings are parsed independently, and that is the contract,
 * not an implementation detail: a stated theme with no controls (the
 * builder's workspace-theme sync) must leave the author's checklist
 * untouched, so an absent field returns undefined — "change nothing" —
 * rather than a defaulted object.
 */
export async function parsePublishBody(
  request: Request,
): Promise<PublishSettings> {
  const stated = await statedFields(request) ?? {};
  const { settingsRevision } = stated;
  if (settingsRevision === undefined) return statedSettings(stated);
  if (!isRevision(settingsRevision)) invalid(`The "settingsRevision" field takes the revision that came with the settings.`);
  return { ...statedSettings(stated), settingsRevision };
}

const isRevision = (value: unknown): value is string => typeof value === "string" && value !== "";

/** A save of the settings alone: the same two, checked the same way, with the
 * revision of the ones it was made from. */
export interface SettingsChange extends PublishSettings {
  settingsRevision: string;
}

const CHANGE_FIELDS = ["theme", "viewerControls", "settingsRevision"];

export async function parseSettingsChange(request: Request): Promise<SettingsChange> {
  const stated = await statedFields(request) ?? {};
  const unknown = Object.keys(stated).filter((key) => !CHANGE_FIELDS.includes(key));
  if (unknown.length > 0) invalid(`The request body accepts ${CHANGE_FIELDS.join(", ")}; not ${unknown.join(", ")}.`);
  const { settingsRevision } = stated;
  if (!isRevision(settingsRevision)) invalid("Read these settings first, then send their revision as settingsRevision.");
  return { ...statedSettings(stated), settingsRevision };
}

function statedSettings(stated: Record<string, unknown>): PublishSettings {
  return { theme: parseTheme(stated), viewerControls: parseViewerControls(stated) };
}

function parseTheme(body: Record<string, unknown>): PublishedTheme | undefined {
  if (!("theme" in body) || body.theme === undefined) return undefined;
  if (body.theme !== "light" && body.theme !== "dark") {
    invalid(`The "theme" field accepts "light" or "dark".`);
  }
  return body.theme;
}

function parseViewerControls(
  body: Record<string, unknown>,
): Partial<ViewerControls> | undefined {
  if (!("viewerControls" in body) || body.viewerControls === undefined) {
    return undefined;
  }
  return checkedViewerControls(body.viewerControls);
}

/** The one check of a stated control set, for publishing and for the look at
 * a draft before it: neither takes what the other refuses. A set that states
 * nothing but the retired control is none at all: read as an empty one, it
 * would turn every other control back on. */
export function checkedViewerControls(stated: unknown): Partial<ViewerControls> | undefined {
  if (typeof stated !== "object" || stated === null || Array.isArray(stated)) {
    invalid(`The "viewerControls" field must be a JSON object.`);
  }
  const source = stated as Record<string, unknown>;
  const unknown = Object.keys(source).filter(
    (key) => key !== RETIRED_CONTROL && !(CONTROL_KEYS as readonly string[]).includes(key),
  );
  if (unknown.length > 0) {
    invalid(
      `The "viewerControls" field accepts ${CONTROL_KEYS.join(", ")}; ` +
        `not ${unknown.join(", ")}.`,
    );
  }
  const named = Object.keys(source).filter((key) => source[key] !== undefined);
  for (const key of named) {
    if (typeof source[key] !== "boolean") {
      invalid(`The "viewerControls.${key}" field accepts true or false.`);
    }
  }
  if (named.length > 0 && named.every((key) => key === RETIRED_CONTROL)) return undefined;
  return Object.fromEntries(named.filter((key) => key !== RETIRED_CONTROL).map((key) => [key, source[key]]));
}
