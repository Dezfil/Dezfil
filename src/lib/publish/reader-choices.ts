import { createHash } from "node:crypto";
import { ApiError } from "@/lib/api/errors";
import { ERROR_CATALOGUE } from "@/lib/api/error-catalogue";
import { requireRule } from "@/lib/auth/instance-rules";
import type { AccountScope } from "@/lib/auth/scope";
import { requireMapFor } from "@/lib/map-access";
import { metadataDb } from "@/lib/metadata/db";
import { documentFacts, type DocumentFacts } from "@/lib/metadata/document-facts";
import { stableJson } from "@/lib/metadata/history";
import { getPublishedTheme, getViewerControls, keepReaderChoices, normalizeViewerControls, setPublishedTheme, setViewerControls,
  type MapRecord, type PublishedTheme, type ViewerControls } from "@/lib/metadata/maps";
import { compareDocumentRevision, recordDocumentChanges } from "@/lib/metadata/revisions";
import type { SettingsChange } from "./publish-body";
import type { PublishSettings } from "./publication-state";

/**
 * What a map's owner chose for its readers: the mode the page opens in and
 * the controls on it. The choices belong to the map and outlive a link, so
 * they can be made before the first one and stay after Unpublish.
 *
 * They stand beside the map and not in it. A map's record, its history and
 * its copies never carry them, because an editor reads, undoes and copies
 * those. While the map is published its page shows the choices to everybody;
 * while it is not, they are the owner's alone to read, and saving one leaves
 * no trace in what anybody else is told of the map.
 */
export interface PublicationSettings extends DocumentFacts {
  published: boolean;
  /** Null while nobody has chosen one. */
  theme: PublishedTheme | null;
  viewerControls: ViewerControls;
  /** What a save names to say which choices it was made from. */
  revision: string;
}

function readSettings(map: MapRecord): PublicationSettings {
  const theme = getPublishedTheme(map.id) ?? (map.publishToken ? "dark" : null);
  const viewerControls = normalizeViewerControls(getViewerControls(map.id));
  // The time of publishing is part of it: a choice made for a draft is not
  // put on a page that went public meanwhile, and the other way round.
  const revision = createHash("sha256").update(stableJson([map.publishedAt, theme, viewerControls])).digest("hex").slice(0, 32);
  return { ...documentFacts({ kind: "map", id: map.id }), published: map.publishToken !== null, theme, viewerControls, revision };
}

export function getPublicationSettings(scope: AccountScope, id: string): PublicationSettings {
  return metadataDb().transaction(() => readSettings(requireMapFor(scope, id, "publication")))();
}

/** Refuses a call that was made from other choices than the map has. It says
 * nothing about the map, which can be the one the caller read. For use inside
 * the transaction of the change, after its caller's standing is checked. */
export function requireSettingsRevision(map: MapRecord, settingsRevision: string): PublicationSettings {
  const saved = readSettings(map);
  if (saved.revision !== settingsRevision) throw new ApiError("settings_changed", ERROR_CATALOGUE.settings_changed, 409);
  return saved;
}

/** Saves the stated choices without publishing. One that is left out stays,
 * each of the controls too: a call that names one of them leaves the others,
 * where a publish call states the whole set. A caller that holds the map as
 * well says from which version of it, and is refused when that is outdated:
 * on a published map the answer carries the map's next revision, and taking
 * that one over would hide what somebody else changed in between. */
export function savePublicationSettings(scope: AccountScope, id: string, { settingsRevision, ...change }: SettingsChange,
  { editRevision = null }: { editRevision?: string | null } = {}): PublicationSettings {
  return metadataDb().transaction(() => {
    const map = requireMapFor(scope, id, "publication");
    if (editRevision !== null) compareDocumentRevision({ kind: "map", id, expectedRevision: editRevision });
    const saved = requireSettingsRevision(map, settingsRevision);
    const stated = { ...change, viewerControls: change.viewerControls && { ...saved.viewerControls, ...change.viewerControls } };
    if (map.publishToken) changeLiveChoices(scope, id, stated);
    else keepReaderChoices(id, stated);
    return readSettings(map);
  }).immediate();
}

/** Changes what a published page shows, for everybody who works on the map
 * too. Who may publish governs it; a call that changes nothing is none. */
export function changeLiveChoices(scope: AccountScope, id: string, { theme, viewerControls }: PublishSettings): void {
  const controls = viewerControls && normalizeViewerControls(viewerControls);
  const changed = (theme !== undefined && theme !== (getPublishedTheme(id) ?? "dark")) ||
    (controls !== undefined && stableJson(controls) !== stableJson(normalizeViewerControls(getViewerControls(id))));
  if (!changed) return;
  requireRule(scope.accountId, "publishing.publish");
  if (theme) setPublishedTheme(id, theme);
  if (controls) setViewerControls(id, controls);
  recordDocumentChanges(scope, [{ kind: "map", id }]);
}
