import { admitInstanceCreation } from "@/lib/instance-limit-admission";
import { recordDocumentCreation } from "./revisions";
import { requireAccountScope, type AccountScope } from "@/lib/auth/scope";
import type { Database } from "better-sqlite3";
import { metadataDb } from "./db";
import { getMapByToken, listLayers } from "./map-queries";
export { listMaps, getMap, getMapByToken, listLayers, getLayer } from "./map-queries";
import type { LegendLabels, StoredLabels } from "@/lib/style/legend-keys";
import type { LayerStyle } from "@/lib/style/style";
import {
  type LayerFilter,
  type LayerViz,
  type LegendAttrs,
} from "@/lib/viz";
import type { AttributionLine, BasemapKey } from "@/lib/basemap";

/** A per-map custom basemap style. The attribution snapshot
 * is captured server-side at save time — the credit that stays truthful
 * when the style itself cannot be read later. */
export interface CustomBasemap {
  url: string;
  /** Display name for the picker tile; null shows the URL's hostname. */
  name: string | null;
  attribution: AttributionLine[];
}
import type { BasemapLayers } from "@/lib/basemap-layers";
import type { Corner } from "@/lib/corners";
import type { MapTimeline } from "@/lib/timeline";
import type { MapWidget } from "@/lib/widgets";

export interface Viewport {
  lng: number;
  lat: number;
  zoom: number;
  /** Camera tilt in degrees; absent reads as 0 — flat. */
  pitch?: number;
  /** Camera rotation in degrees; absent reads as 0 — north-up. */
  bearing?: number;
}

export interface Layer {
  id: string;
  mapId: string;
  name: string;
  sql: string;
  style: LayerStyle;
  visible: boolean;
  /** Fields shown in the hover tooltip; null = automatic (first few). */
  tooltip: string[] | null;
  /** Fields shown in the click pop-up; null = automatic — independent of
   * the tooltip so the two can differ. */
  popup: string[] | null;
  /** The author's explicit published-field list; null = the
   * derived minimal projection. The functional core always publishes. */
  publishedFields: string[] | null;
  /** Whether the layer contributes to the map legend. */
  inLegend: boolean;
  /** How the result is drawn: points (raw), hexbin/grid (aggregated), heatmap. */
  viz: LayerViz;
  /** Structured refinements of the result; SQL stays the source of truth. */
  filters: LayerFilter[];
  /** Legend title override; null = the layer name. */
  legendTitle: string | null;
  /** Per-entry legend label overrides; null = all automatic. */
  legendLabels: (string | null)[] | null;
  /** The same labels, and those of lines the legend does not show at present,
   * by the key of what each one names (see style/legend-keys). A layer read
   * from the store always has it. */
  legendLabelsByKey?: LegendLabels | null;
  /** Per-channel legend attribute-name overrides; null = all automatic. */
  legendAttrs: LegendAttrs | null;
  ordinal: number;
  createdAt: string;
  updatedAt: string;
}

export type NoteCorner = Corner;

/** The map's one optional note: shown as a floating box on the
 * builder canvas and the published view. */
export interface MapNote {
  /** Optional heading above the body. */
  title: string | null;
  /** The text, in the safe formatting subset. */
  body: string;
  corner: NoteCorner;
}

/** The published view's authored default theme. Deliberately
 * NOT a MapRecord field: ordinary map APIs return records whole and
 * duplication spreads them, so keeping the theme off the record confines
 * it to the publish and published-view contracts by construction. */
export type PublishedTheme = "light" | "dark";

/** Which optional reader controls an active publication exposes (spec
 * Zoom and point-north are never listed: a published map a reader
 * cannot navigate reads as broken, so they are not the author's to remove.
 * Publication-only state for the same reason as PublishedTheme above — off
 * MapRecord, so no ordinary map API or duplication can carry it. */
export interface ViewerControls {
  /** The 3D tilt toggle. */
  tilt: boolean;
  /** The fit-to-data button. */
  fit: boolean;
  /** Whether the page opens with the tooltips under the pointer shown. */
  tooltips: boolean;
  /** The button that hides and shows them. */
  tooltipButton: boolean;
  /** The basemap picker. */
  basemap: boolean;
  /** The cursor coordinate readout in the attribution strip. */
  coords: boolean;
}

/** Every control on: a publication that states nothing, and every
 * publication made before 0077. The one place the default is decided. */
export const ALL_VIEWER_CONTROLS: ViewerControls = {
  tilt: true,
  fit: true,
  tooltips: true,
  tooltipButton: true,
  basemap: true,
  coords: true,
};

/** Normalize a stated or stored control set. A stated setting fills its
 * omitted members with enabled; null — never published with one, or
 * published — reads as every control on. Unknown keys, a control that pages
 * no longer have among them, and non-boolean values are ignored rather than
 * trusted: what is stored of them goes when the set is next written. */
export function normalizeViewerControls(
  value: Partial<ViewerControls> | null | undefined,
): ViewerControls {
  if (!value) return { ...ALL_VIEWER_CONTROLS };
  const pick = (key: keyof ViewerControls) =>
    typeof value[key] === "boolean" ? (value[key] as boolean) : true;
  return {
    tilt: pick("tilt"),
    fit: pick("fit"),
    tooltips: pick("tooltips"),
    tooltipButton: pick("tooltipButton"),
    basemap: pick("basemap"),
    coords: pick("coords"),
  };
}

export interface MapRecord {
  id: string;
  name: string;
  viewport: Viewport;
  /** Chosen basemap; null = deployment default. */
  basemap: BasemapKey | null;
  /** Custom basemap style; null = none. When set it wins
   * over the key, which it never touches. */
  customBasemap: CustomBasemap | null;
  /** Hidden basemap content groups; null = all visible (every earlier map). */
  basemapLayers: BasemapLayers | null;
  /** The map's note; null = no box (every earlier map). */
  note: MapNote | null;
  /** Where the legend sits; null = bottom-left (every earlier map). */
  legendCorner: Corner | null;
  /** The manual legend arrangement: layer ids in legend
   * order, top first; null = automatic — follow the layer panel (every
   * earlier map). */
  legendOrder: string[] | null;
  /** The docked playback timeline; null = none (every earlier map). */
  timeline: MapTimeline | null;
  /** Ordered widget list; empty for every earlier map. */
  widgets: MapWidget[];
  /** Whether widgets ship with the published view. */
  widgetsPublished: boolean;
  /** The link's token: the capability a publication is. Every map read
   * gives it to the map's owner alone; anyone else reads null. */
  publishToken: string | null;
  publishedAt: string | null;
  /** Whether a publication is live, which everyone who reaches the map
   * reads: derived from the stored token, never stored itself. */
  published: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface MapWithLayers extends MapRecord {
  layers: Layer[];
}

// ---- maps ----

/** Insert a map owned by the acting account. Its SQL home is the creator's
 * space unless `home` names another: a copy keeps its source's home. */
export function insertMap(scope: AccountScope, m: MapRecord, db: Database = metadataDb(), home?: string): void {
  const ownerId = requireAccountScope(scope, db);
  db.transaction(() => {
  admitInstanceCreation("maps", db);
  db.prepare(
    `INSERT INTO maps
       (owner_id, home_account_id, id, name, view_lng, view_lat, view_zoom, view_pitch, view_bearing, basemap, custom_basemap, basemap_layers, note, legend_corner, legend_order, timeline, widgets, widgets_published, publish_token, published_at, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    ownerId,
    home ?? ownerId,
    m.id,
    m.name,
    m.viewport.lng,
    m.viewport.lat,
    m.viewport.zoom,
    m.viewport.pitch ?? 0,
    m.viewport.bearing ?? 0,
    m.basemap,
    m.customBasemap ? JSON.stringify(m.customBasemap) : null,
    m.basemapLayers ? JSON.stringify(m.basemapLayers) : null,
    m.note ? JSON.stringify(m.note) : null,
    m.legendCorner,
    m.legendOrder ? JSON.stringify(m.legendOrder) : null,
    m.timeline ? JSON.stringify(m.timeline) : null,
    m.widgets.length ? JSON.stringify(m.widgets) : null,
    m.widgetsPublished ? 1 : 0,
    m.publishToken,
    m.publishedAt,
    m.createdAt,
    m.updatedAt,
  );
  recordDocumentCreation(scope, { kind: "map", id: m.id }, db);
  }).immediate();
}

/** The account whose space a map's SQL is evaluated in; null only for a
 * map that does not exist or awaits first-account adoption. */
export function mapHome(id: string, db: Database = metadataDb()): string | null {
  const row = db.prepare("SELECT home_account_id FROM maps WHERE id = ?").get(id) as { home_account_id: string | null } | undefined;
  return row?.home_account_id ?? null;
}

/** Read a published map and its ordered layers from one SQLite snapshot.
 * Callers use the serialized value as a cheap durable revision: unlike
 * updated_at alone, it also observes reorder operations and delete/restore
 * cycles that can retain the same ids. The authored theme rides the
 * snapshot and is part of the revision, so an in-place theme update
 * retires cached published payloads immediately.
 *
 * Every publication-only field must be added to the revision tuple by
 * hand: the map half is a normalized MapRecord, not a row passthrough, so
 * a new column is invisible to it. The viewer controls join for exactly
 * that reason — without the tuple entry a changed checklist would serve
 * stale for the whole freshness bound. */
export function getPublishedSnapshot(
  token: string,
  db: Database = metadataDb(),
): {
  map: MapRecord;
  layers: Layer[];
  publishedTheme: PublishedTheme | null;
  viewerControls: ViewerControls | null;
  revision: string;
} | null {
  return db.transaction(() => {
    const map = getMapByToken(token, db);
    if (!map) return null;
    const layers = listLayers(map.id, db);
    const publishedTheme = getPublishedTheme(map.id, db);
    const viewerControls = getViewerControls(map.id, db);
    return {
      map,
      layers,
      publishedTheme,
      viewerControls,
      revision: JSON.stringify([
        map,
        layers,
        publishedTheme,
        viewerControls,
      ]),
    };
  })();
}

/** The authored published theme; null reads as dark. It is the owner's choice,
 * and stands without a publication too. */
export function getPublishedTheme(
  id: string,
  db: Database = metadataDb(),
): PublishedTheme | null {
  const row = db
    .prepare(`SELECT published_theme FROM maps WHERE id = ?`)
    .get(id) as { published_theme: string | null } | undefined;
  return (row?.published_theme as PublishedTheme | null) ?? null;
}

/** Write the authored published theme. Publish-lifecycle callers only —
 * the field is not reachable through updateMapFields, so no ordinary map
 * edit can touch it. */
export function setPublishedTheme(
  id: string,
  theme: PublishedTheme | null,
  db: Database = metadataDb(),
): void {
  db.prepare(`UPDATE maps SET published_theme = ?, updated_at = ? WHERE id = ?`)
    .run(theme, new Date().toISOString(), id);
}

/** Keep what the owner chose for readers while the map is not published. The
 * row's own dates stay: everybody who reaches the map reads them, and that the
 * owner chose something is the owner's alone to know. */
export function keepReaderChoices(
  id: string,
  { theme, viewerControls }: { theme?: PublishedTheme; viewerControls?: Partial<ViewerControls> },
  db: Database = metadataDb(),
): void {
  if (theme) db.prepare(`UPDATE maps SET published_theme = ? WHERE id = ?`).run(theme, id);
  if (viewerControls) {
    db.prepare(`UPDATE maps SET viewer_controls = ? WHERE id = ?`).run(JSON.stringify(normalizeViewerControls(viewerControls)), id);
  }
}

/** The stated viewer controls; null when
 * none was ever stated — which normalizes to every control on. Stored
 * text that no longer parses degrades to null rather than throwing: a
 * published page must keep rendering. */
export function getViewerControls(
  id: string,
  db: Database = metadataDb(),
): ViewerControls | null {
  const row = db
    .prepare(`SELECT viewer_controls FROM maps WHERE id = ?`)
    .get(id) as { viewer_controls: string | null } | undefined;
  if (!row?.viewer_controls) return null;
  try {
    return normalizeViewerControls(
      JSON.parse(row.viewer_controls) as Partial<ViewerControls>,
    );
  } catch {
    return null;
  }
}

/** Write a publication's viewer controls. Publish-lifecycle
 * callers only, like the theme above — unreachable from updateMapFields,
 * so no ordinary map edit can touch it. */
export function setViewerControls(
  id: string,
  controls: ViewerControls | null,
  db: Database = metadataDb(),
): void {
  db.prepare(`UPDATE maps SET viewer_controls = ?, updated_at = ? WHERE id = ?`)
    .run(controls ? JSON.stringify(controls) : null, new Date().toISOString(), id);
}

export function updateMapFields(
  id: string,
  fields: Partial<{
    name: string;
    viewport: Viewport;
    basemap: BasemapKey | null;
    customBasemap: CustomBasemap | null;
    basemapLayers: BasemapLayers | null;
    note: MapNote | null;
    legendCorner: Corner | null;
    legendOrder: string[] | null;
    timeline: MapTimeline | null;
    widgets: MapWidget[];
    widgetsPublished: boolean;
    publishToken: string | null;
    publishedAt: string | null;
  }>,
  db: Database = metadataDb(),
): void {
  const sets: string[] = [];
  const values: unknown[] = [];
  if (fields.name !== undefined) {
    sets.push("name = ?");
    values.push(fields.name);
  }
  if (fields.note !== undefined) {
    sets.push("note = ?");
    values.push(fields.note ? JSON.stringify(fields.note) : null);
  }
  if (fields.viewport !== undefined) {
    sets.push(
      "view_lng = ?",
      "view_lat = ?",
      "view_zoom = ?",
      "view_pitch = ?",
      "view_bearing = ?",
    );
    values.push(
      fields.viewport.lng,
      fields.viewport.lat,
      fields.viewport.zoom,
      fields.viewport.pitch ?? 0,
      fields.viewport.bearing ?? 0,
    );
  }
  if (fields.basemap !== undefined) {
    sets.push("basemap = ?");
    values.push(fields.basemap);
  }
  if (fields.customBasemap !== undefined) {
    sets.push("custom_basemap = ?");
    values.push(
      fields.customBasemap ? JSON.stringify(fields.customBasemap) : null,
    );
  }
  if (fields.basemapLayers !== undefined) {
    sets.push("basemap_layers = ?");
    values.push(
      fields.basemapLayers ? JSON.stringify(fields.basemapLayers) : null,
    );
  }
  if (fields.legendCorner !== undefined) {
    sets.push("legend_corner = ?");
    values.push(fields.legendCorner);
  }
  if (fields.legendOrder !== undefined) {
    sets.push("legend_order = ?");
    values.push(fields.legendOrder ? JSON.stringify(fields.legendOrder) : null);
  }
  if (fields.timeline !== undefined) {
    sets.push("timeline = ?");
    values.push(fields.timeline ? JSON.stringify(fields.timeline) : null);
  }
  if (fields.widgets !== undefined) {
    sets.push("widgets = ?");
    values.push(fields.widgets.length ? JSON.stringify(fields.widgets) : null);
  }
  if (fields.widgetsPublished !== undefined) {
    sets.push("widgets_published = ?");
    values.push(fields.widgetsPublished ? 1 : 0);
  }
  if (fields.publishToken !== undefined) {
    sets.push("publish_token = ?");
    values.push(fields.publishToken);
  }
  if (fields.publishedAt !== undefined) {
    sets.push("published_at = ?");
    values.push(fields.publishedAt);
  }
  sets.push("updated_at = ?");
  values.push(new Date().toISOString());
  values.push(id);
  db.prepare(`UPDATE maps SET ${sets.join(", ")} WHERE id = ?`).run(...values);
}

export function deleteMap(id: string, db: Database = metadataDb()): boolean {
  return db.prepare(`DELETE FROM maps WHERE id = ?`).run(id).changes > 0;
}

// ---- layers ----

const storedText = (labels: StoredLabels) => (labels ? JSON.stringify(labels) : null);

export function insertLayer(layer: Layer, db: Database = metadataDb()): void {
  db.prepare(
    `INSERT INTO layers
       (id, map_id, name, sql, style, visible, tooltip, popup, published_fields, in_legend,
        viz, filters, legend_title, legend_labels, legend_attrs, ordinal, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    layer.id,
    layer.mapId,
    layer.name,
    layer.sql,
    JSON.stringify(layer.style),
    layer.visible ? 1 : 0,
    layer.tooltip ? JSON.stringify(layer.tooltip) : null,
    layer.popup ? JSON.stringify(layer.popup) : null,
    // Earlier history images restore without the field — null reads as
    // the derived default, which is the announced migration.
    layer.publishedFields ? JSON.stringify(layer.publishedFields) : null,
    layer.inLegend ? 1 : 0,
    layer.viz.type === "points" ? null : JSON.stringify(layer.viz),
    layer.filters.length ? JSON.stringify(layer.filters) : null,
    layer.legendTitle,
    // A step an earlier version recorded has the list alone.
    storedText(layer.legendLabelsByKey ?? layer.legendLabels),
    layer.legendAttrs ? JSON.stringify(layer.legendAttrs) : null,
    layer.ordinal,
    layer.createdAt,
    layer.updatedAt,
  );
}

export function nextOrdinal(mapId: string, db: Database = metadataDb()): number {
  const row = db
    .prepare(`SELECT COALESCE(MAX(ordinal), -1) AS m FROM layers WHERE map_id = ?`)
    .get(mapId) as { m: number };
  return row.m + 1;
}

export function updateLayerFields(
  id: string,
  fields: Partial<{
    name: string;
    sql: string;
    style: LayerStyle;
    visible: boolean;
    tooltip: string[] | null;
    popup: string[] | null;
    publishedFields: string[] | null;
    inLegend: boolean;
    viz: LayerViz;
    filters: LayerFilter[];
    legendTitle: string | null;
    legendLabels: StoredLabels;
    legendAttrs: LegendAttrs | null;
    ordinal: number;
  }>,
  db: Database = metadataDb(),
): void {
  const sets: string[] = [];
  const values: unknown[] = [];
  if (fields.name !== undefined) {
    sets.push("name = ?");
    values.push(fields.name);
  }
  if (fields.sql !== undefined) {
    sets.push("sql = ?");
    values.push(fields.sql);
  }
  if (fields.style !== undefined) {
    sets.push("style = ?");
    values.push(JSON.stringify(fields.style));
  }
  if (fields.visible !== undefined) {
    sets.push("visible = ?");
    values.push(fields.visible ? 1 : 0);
  }
  if (fields.tooltip !== undefined) {
    sets.push("tooltip = ?");
    values.push(fields.tooltip ? JSON.stringify(fields.tooltip) : null);
  }
  if (fields.popup !== undefined) {
    sets.push("popup = ?");
    values.push(fields.popup ? JSON.stringify(fields.popup) : null);
  }
  if (fields.publishedFields !== undefined) {
    sets.push("published_fields = ?");
    values.push(
      fields.publishedFields ? JSON.stringify(fields.publishedFields) : null,
    );
  }
  if (fields.inLegend !== undefined) {
    sets.push("in_legend = ?");
    values.push(fields.inLegend ? 1 : 0);
  }
  if (fields.viz !== undefined) {
    sets.push("viz = ?");
    values.push(fields.viz.type === "points" ? null : JSON.stringify(fields.viz));
  }
  if (fields.filters !== undefined) {
    sets.push("filters = ?");
    values.push(fields.filters.length ? JSON.stringify(fields.filters) : null);
  }
  if (fields.legendTitle !== undefined) {
    sets.push("legend_title = ?");
    values.push(fields.legendTitle);
  }
  if (fields.legendLabels !== undefined) {
    sets.push("legend_labels = ?");
    values.push(storedText(fields.legendLabels));
  }
  if (fields.legendAttrs !== undefined) {
    sets.push("legend_attrs = ?");
    values.push(fields.legendAttrs ? JSON.stringify(fields.legendAttrs) : null);
  }
  if (fields.ordinal !== undefined) {
    sets.push("ordinal = ?");
    values.push(fields.ordinal);
  }
  sets.push("updated_at = ?");
  values.push(new Date().toISOString());
  values.push(id);
  db.prepare(`UPDATE layers SET ${sets.join(", ")} WHERE id = ?`).run(...values);
}

export function deleteLayer(id: string, db: Database = metadataDb()): boolean {
  return db.prepare(`DELETE FROM layers WHERE id = ?`).run(id).changes > 0;
}

/** Apply a full ordering by id (spec: layer order is writable). */
export function reorderLayers(
  mapId: string,
  orderedIds: string[],
  db: Database = metadataDb(),
): void {
  const stmt = db.prepare(
    `UPDATE layers SET ordinal = ? WHERE id = ? AND map_id = ?`,
  );
  db.transaction(() => {
    orderedIds.forEach((id, i) => stmt.run(i, id, mapId));
  })();
}
