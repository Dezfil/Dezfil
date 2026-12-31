import type { Database } from "better-sqlite3";
import { recoverCamera } from "@/lib/camera-bounds";
import { labelsByKey, labelsByPosition, type StoredLabels } from "@/lib/style/legend-keys";
import { normalizeStyle } from "@/lib/style/style";
import { normalizeViz, POINTS_VIZ, type LayerFilter, type LayerViz, type LegendAttrs } from "@/lib/viz";
import type { BasemapKey } from "@/lib/basemap";
import type { BasemapLayers } from "@/lib/basemap-layers";
import type { Corner } from "@/lib/corners";
import type { MapTimeline } from "@/lib/timeline";
import { normalizeWidget, type MapWidget } from "@/lib/widgets";
import { metadataDb } from "./db";
import type { CustomBasemap, Layer, MapNote, MapRecord } from "./maps";
import { requireAccountScope, type AccountScope } from "@/lib/auth/scope";
import { requireOwnedResource, resourceAbsent } from "@/lib/auth/owned-resource";
import { REACHED_PROJECTS } from "@/lib/auth/reach";

/** Private listings select the owner's rows before projection or aggregation. */
export function listOwnedMaps(scope: AccountScope, db: Database = metadataDb()): MapRecord[] {
  const ownerId = requireAccountScope(scope, db);
  return (db.prepare("SELECT * FROM maps WHERE owner_id = ? ORDER BY created_at DESC")
    .all(ownerId) as MapRow[]).map(mapFromRow);
}

/** Who owns a map, whose space its SQL binds in, and where it is filed. */
export interface MapStanding {
  ownerId: string;
  homeId: string | null;
  projectId: string | null;
}
type StandingRow = { owner_id: string; home_account_id: string | null; project_id: string | null };
const standingOf = (row: StandingRow): MapStanding =>
  ({ ownerId: row.owner_id, homeId: row.home_account_id, projectId: row.project_id });

/** The maps an account reaches: its own, and every map filed in a project it
 * owns or belongs to. Most recent first, and by identity where two are as
 * recent: a project's archive numbers maps of one name in the same order. The
 * rows are selected through the reach rule before anything is decoded. */
export function listReachableMaps(scope: AccountScope, db: Database = metadataDb()): (MapStanding & { map: MapRecord })[] {
  const me = requireAccountScope(scope, db);
  const rows = db.prepare(`SELECT * FROM maps WHERE (owner_id = @me OR project_id IN (${REACHED_PROJECTS})) AND owner_id IN (SELECT id FROM accounts WHERE status NOT IN ('deleting', 'deleted'))
    ORDER BY created_at DESC, id DESC`).all({ me }) as (MapRow & StandingRow)[];
  return rows.map(row => ({ map: mapFromRow(row), ...standingOf(row) }));
}

/** A map's standing, for a caller the reach kernel has already admitted. */
export function mapStanding(id: string, db: Database = metadataDb()): MapStanding | null {
  const row = db.prepare("SELECT owner_id, home_account_id, project_id FROM maps WHERE id = ?").get(id) as StandingRow | undefined;
  return row ? standingOf(row) : null;
}

export function getOwnedMap(scope: AccountScope, id: string, db: Database = metadataDb()): MapRecord {
  const ownerId = requireAccountScope(scope, db);
  const row = db.prepare("SELECT * FROM maps WHERE id = ? AND owner_id = ?").get(id, ownerId) as MapRow | undefined;
  if (!row) throw resourceAbsent();
  return mapFromRow(row);
}

/** A map cannot disclose a project belonging to another account. */
export function ownedMapProjectId(scope: AccountScope, id: string, db: Database = metadataDb()): string | null {
  const ownerId = requireAccountScope(scope, db);
  requireOwnedResource(scope, "map", id, db);
  const row = db.prepare(`SELECT p.id FROM projects p JOIN maps m ON m.project_id = p.id
    WHERE m.id = ? AND m.owner_id = ? AND p.owner_id = ?`).get(id, ownerId, ownerId) as { id: string } | undefined;
  return row?.id ?? null;
}

interface MapRow {
  id: string;
  name: string;
  view_lng: number;
  view_lat: number;
  view_zoom: number;
  view_pitch: number;
  view_bearing: number;
  basemap: string | null;
  custom_basemap: string | null;
  basemap_layers: string | null;
  note: string | null;
  legend_corner: string | null;
  legend_order: string | null;
  timeline: string | null;
  widgets: string | null;
  widgets_published: 0 | 1;
  publish_token: string | null;
  published_at: string | null;
  created_at: string;
  updated_at: string;
}

interface LayerRow {
  id: string;
  map_id: string;
  name: string;
  sql: string;
  style: string;
  visible: 0 | 1;
  tooltip: string | null;
  popup: string | null;
  published_fields: string | null;
  in_legend: 0 | 1;
  viz: string | null;
  filters: string | null;
  legend_title: string | null;
  legend_labels: string | null;
  legend_attrs: string | null;
  ordinal: number;
  created_at: string;
  updated_at: string;
}

function mapFromRow(r: MapRow): MapRecord {
  return {
    id: r.id,
    name: r.name,
    viewport: recoverCamera({
      lng: r.view_lng,
      lat: r.view_lat,
      zoom: r.view_zoom,
      pitch: r.view_pitch ?? 0,
      bearing: r.view_bearing ?? 0,
    }),
    basemap: (r.basemap as BasemapKey | null) ?? null,
    customBasemap: r.custom_basemap
      ? (JSON.parse(r.custom_basemap) as CustomBasemap)
      : null,
    basemapLayers: r.basemap_layers
      ? (JSON.parse(r.basemap_layers) as BasemapLayers)
      : null,
    note: r.note ? (JSON.parse(r.note) as MapNote) : null,
    legendCorner: (r.legend_corner as Corner | null) ?? null,
    legendOrder: r.legend_order
      ? (JSON.parse(r.legend_order) as string[])
      : null,
    timeline: r.timeline ? (JSON.parse(r.timeline) as MapTimeline) : null,
    // Earlier rows (and SQL-migrated notes) normalize the newer fields.
    widgets: r.widgets
      ? (JSON.parse(r.widgets) as MapWidget[]).map(normalizeWidget)
      : [],
    widgetsPublished: r.widgets_published === 1,
    publishToken: r.publish_token,
    publishedAt: r.published_at,
    published: r.publish_token !== null,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

const parsedLabels = (text: string | null) => (text ? (JSON.parse(text) as StoredLabels) : null);

/** Legend labels are stored as the list they were given in or by the key of
 * their line, and read as both. */
function legendLabelsFromRow(r: LayerRow): Pick<Layer, "legendLabels" | "legendLabelsByKey"> {
  const stored = parsedLabels(r.legend_labels);
  if (!stored) return { legendLabels: null, legendLabelsByKey: null };
  const source = { style: normalizeStyle(JSON.parse(r.style)), viz: r.viz ? normalizeViz(JSON.parse(r.viz) as LayerViz) : POINTS_VIZ };
  const legendLabelsByKey = labelsByKey(stored, source);
  return { legendLabels: Array.isArray(stored) ? stored : labelsByPosition(legendLabelsByKey, source), legendLabelsByKey };
}

/** The legend labels of a layer in the form they are stored in. */
export function storedLegendLabels(id: string, db: Database = metadataDb()): StoredLabels {
  const row = db.prepare("SELECT legend_labels AS labels FROM layers WHERE id = ?").get(id) as { labels: string | null } | undefined;
  return parsedLabels(row?.labels ?? null);
}

function layerFromRow(r: LayerRow): Layer {
  return {
    id: r.id,
    mapId: r.map_id,
    name: r.name,
    sql: r.sql,
    // Styles persisted lack the newer fields; normalize on read.
    style: normalizeStyle(JSON.parse(r.style)),
    visible: r.visible === 1,
    tooltip: r.tooltip ? (JSON.parse(r.tooltip) as string[]) : null,
    popup: r.popup ? (JSON.parse(r.popup) as string[]) : null,
    publishedFields: r.published_fields
      ? (JSON.parse(r.published_fields) as string[])
      : null,
    inLegend: r.in_legend === 1,
    // Pre-raw points, no filters, automatic legend text. Earlier hex bins
    // carry an H3 resolution; normalize on read.
    viz: r.viz ? normalizeViz(JSON.parse(r.viz) as LayerViz) : POINTS_VIZ,
    filters: r.filters ? (JSON.parse(r.filters) as LayerFilter[]) : [],
    legendTitle: r.legend_title,
    ...legendLabelsFromRow(r),
    legendAttrs: r.legend_attrs
      ? (JSON.parse(r.legend_attrs) as LegendAttrs)
      : null,
    ordinal: r.ordinal,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

export function listMaps(db: Database = metadataDb()): MapRecord[] {
  // Most recent first: the maps screen reads in this order.
  return (
    db.prepare(`SELECT * FROM maps ORDER BY created_at DESC`).all() as MapRow[]
  ).map(mapFromRow);
}

export function getMap(id: string, db: Database = metadataDb()): MapRecord | null {
  const row = db.prepare(`SELECT * FROM maps WHERE id = ?`).get(id) as
    | MapRow
    | undefined;
  return row ? mapFromRow(row) : null;
}

export function getMapByToken(
  token: string,
  db: Database = metadataDb(),
): MapRecord | null {
  const row = db
    .prepare(`SELECT * FROM maps WHERE publish_token = ?`)
    .get(token) as MapRow | undefined;
  return row ? mapFromRow(row) : null;
}

export function listLayers(mapId: string, db: Database = metadataDb()): Layer[] {
  return (
    db
      .prepare(`SELECT * FROM layers WHERE map_id = ? ORDER BY ordinal`)
      .all(mapId) as LayerRow[]
  ).map(layerFromRow);
}

export function getLayer(id: string, db: Database = metadataDb()): Layer | null {
  const row = db.prepare(`SELECT * FROM layers WHERE id = ?`).get(id) as
    | LayerRow
    | undefined;
  return row ? layerFromRow(row) : null;
}

/** Select the parent owner before decoding a private layer's definition. */
export function getOwnedLayer(scope: AccountScope, id: string, db: Database = metadataDb()): Layer {
  const ownerId = requireAccountScope(scope, db);
  const row = db.prepare(`SELECT l.* FROM layers l JOIN maps m ON m.id = l.map_id
    WHERE l.id = ? AND m.owner_id = ?`).get(id, ownerId) as LayerRow | undefined;
  if (!row) throw resourceAbsent();
  return layerFromRow(row);
}
