import { documentFacts, type DocumentFacts } from "@/lib/metadata/document-facts";
import { recordDocumentChanges, requireDocumentRevision } from "@/lib/metadata/revisions";
import type { AccountScope } from "@/lib/auth/scope";
import { requireRule } from "@/lib/auth/instance-rules";
import { ownsMap, requireMap, requireMapFor } from "@/lib/map-access";
import { ApiError } from "@/lib/api/errors";
import { metadataDb } from "@/lib/metadata/db";
import { getMap, getMapByToken, getPublishedTheme, getViewerControls,
  normalizeViewerControls, setPublishedTheme, setViewerControls,
  updateMapFields, type PublishedTheme, type ViewerControls } from "@/lib/metadata/maps";
import { changeLiveChoices, requireSettingsRevision } from "./reader-choices";
import { generateToken } from "./token";
import { isTemplateDocumentId } from "@/lib/templates/ids";
import { invalidatePublishedToken } from "./publication-resolution";

export interface PublishState {
  token: string;
  publishedAt: string;
}

/** The active publication's authored settings. The author
 * surface reads this: a map record deliberately carries no publication
 * state, so without it the publish surface could not show the default it
 * is about to change. The token is the map owner's alone: anyone else who
 * reaches the map reads the settings without it. */
export interface PublicationState extends Omit<PublishState, "token"> {
  token?: string;
  theme: PublishedTheme;
  viewerControls: ViewerControls;
}

/** What a publish call may state. Each field is independently optional,
 * and that independence is load-bearing: the builder's workspace-theme
 * sync states a theme and nothing else, and must never re-enable
 * controls the author unchecked. */
export interface PublishSettings {
  theme?: PublishedTheme;
  viewerControls?: Partial<ViewerControls>;
  /** The revision of the choices the caller was shown. Another one by now
   * publishes nothing. A call without it takes them as they are. */
  settingsRevision?: string;
}

/** Read an active publication's settings, or null when the map is not
 * published. Normalizing here — not at each surface — is what keeps a
 * earlier publication, an unstated setting and an omitted member all
 * reading as every control on. */
export function getPublicationState(scope: AccountScope, id: string): (PublicationState & DocumentFacts) | null {
  return metadataDb().transaction(() => {
  const map = requireMap(scope, id);
  if (!map.publishToken || !map.publishedAt) return null;
  return {
    ...(ownsMap(scope, id) ? { token: map.publishToken } : {}),
    ...documentFacts({ kind: "map", id }),
    publishedAt: map.publishedAt,
    theme: getPublishedTheme(id) ?? "dark",
    viewerControls: normalizeViewerControls(getViewerControls(id)),
  };
  })();
}

/** Minting, changing and revoking a publication are the map owner's acts.
 * Minting and changing also follow who may publish; revoking never does, so
 * a narrowed rule leaves every owner able to take their map down. */
function requirePublishedMapOwner(scope: AccountScope, id: string, act: "publish" | "unpublish" = "publish") {
  // Publishing a map that is published already changes its settings. A
  // template's map is never one, and its id is never looked up in the store.
  const live = act === "publish" && !isTemplateDocumentId(id) && !!getMap(id)?.publishToken;
  return requireMapFor(scope, id, live ? "publication" : act);
}

/** Publish a map, or return the existing link unchanged if already published
 * (spec: one active link per map; republish returns the same URL). The
 * authored theme is captured here: stated wins; omitted, the one the owner
 * saved is used, or dark where there is none, and on an active publication
 * nothing changes. A stated mode
 * on an active publication updates the stored default in place — the link
 * is the contract and the token never moves for a theme. The viewer
 * controls follow the same in-place rule, and the two settings are tested
 * for presence independently: a call stating only a theme leaves the
 * checklist exactly as the author left it. */
export function publishMap(
  scope: AccountScope,
  id: string,
  settings: PublishSettings = {},
  options: { expectedRevision?: unknown } = {},
): PublishState & DocumentFacts {
  return metadataDb().transaction(() => {
    const map = requirePublishedMapOwner(scope, id);
    requireDocumentRevision(scope, { kind: "map", id, action: "publish", expectedRevision: options.expectedRevision });
    if (settings.settingsRevision !== undefined) requireSettingsRevision(map, settings.settingsRevision);
    if (map.publishToken && map.publishedAt) {
      // A call that changes nothing answers with the link it already has.
      changeLiveChoices(scope, id, settings);
      return { token: map.publishToken, publishedAt: map.publishedAt, ...documentFacts({ kind: "map", id }) };
    }
    requireRule(scope.accountId, "publishing.publish");
    const token = generateToken();
    const publishedAt = new Date().toISOString();
    updateMapFields(id, { publishToken: token, publishedAt });
    // What the call leaves out is what the owner chose before, in an earlier
    // publication or without one. A checklist that nobody ever stated stays
    // unstated, which reads as every control on.
    setPublishedTheme(id, settings.theme ?? getPublishedTheme(id) ?? "dark");
    if (settings.viewerControls) setViewerControls(id, normalizeViewerControls(settings.viewerControls));
    recordDocumentChanges(scope, [{ kind: "map", id }]);
    return { token, publishedAt, ...documentFacts({ kind: "map", id }) };
  }).immediate();
}

/** Unpublish: the link stops resolving immediately; a later republish mints a
 * fresh, unrelated token (spec: rotation is the revocation story). */
export function unpublishMap(scope: AccountScope, id: string, options: { expectedRevision?: unknown } = {}): DocumentFacts {
  const { token, facts } = metadataDb().transaction(() => {
    const map = requirePublishedMapOwner(scope, id, "unpublish");
    requireDocumentRevision(scope, { kind: "map", id, action: "publish", expectedRevision: options.expectedRevision });
    if (!map.publishToken) return { token: null, facts: documentFacts({ kind: "map", id }) };
    updateMapFields(id, { publishToken: null, publishedAt: null });
    // The link alone ends. What the owner chose for readers stays with the
    // map, for the next publication.
    if (map.publishToken) recordDocumentChanges(scope, [{ kind: "map", id }]);
    return { token: map.publishToken, facts: documentFacts({ kind: "map", id }) };
  }).immediate();
  if (token) invalidatePublishedToken(token);
  return facts;
}

/** Guard used by mutation endpoints: a published token never authorizes a
 * write. Kept explicit so the read-only guarantee is testable. */
export function assertNotUsingPublishTokenAsAuth(id: string): void {
  // Map ids and publish tokens are distinct namespaces; a token is never a
  // valid map id for mutation. Present for clarity and future-proofing.
  if (getMapByToken(id) && !getMap(id)) {
    throw new ApiError("not_found", "No such map.", 404);
  }
}
