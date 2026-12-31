/** Existing route responses made explicit for the MCP response contract. */

/** What each change of a drawn shape answers about the map's history. */
export const HISTORY_STEP_SCHEMA = {
  type: ['object', 'null'],
  description: 'The step this change made in a map\'s history: `mapId` is that map, and `id` names the step to undo_change. Null when no history holds it: the map or the drawn layer is gone, the caller may no longer change that map, or nothing changed.',
  properties: { mapId: { type: 'string' }, id: { type: 'string' } },
  required: ['mapId', 'id'],
};
/** A drawing's state, as a layer's render and a shape's step name it. */
export const DRAWING_VERSION_SCHEMA = {
  type: 'object',
  description: 'A drawing and the version it is in. Every change of a drawing gives it a new version, undo and redo included, and none comes back. Send `version` as X-Drawing-Version, the tool\'s `drawing_version` argument, to undo or redo a shape only while the drawing is still that one.',
  properties: { tableId: { type: 'string', description: 'The drawn table\'s id.' }, version: { type: 'string' } },
  required: ['tableId', 'version'],
};
/** What each change of a drawing answers about its state. */
export const DRAWING_CHANGE_SCHEMA = {
  type: 'object',
  description: 'The version this change gave the drawing, and the `previous` one it changed: another one than you saw means somebody changed the drawing in between. Null for a drawing\'s first shape, and for a shape that was stored before and is sent again.',
  properties: { ...DRAWING_VERSION_SCHEMA.properties, previous: { type: ['string', 'null'] } },
  required: ['tableId', 'version', 'previous'],
};
export const SKETCH_ROW_COUNT_RESPONSE = {
  description: 'The remaining row count after the feature change, its history step and the drawing\'s version.',
  content: { 'application/json': { schema: { type: 'object', properties: { rowCount: { type: 'integer', minimum: 0 }, historyStep: HISTORY_STEP_SCHEMA, drawing: DRAWING_CHANGE_SCHEMA }, required: ['rowCount', 'historyStep', 'drawing'] } } },
};
export const QUERY_EXPORT_TICKET = { schema: {
  type: 'object', required: ['ticket', 'key', 'format'],
  properties: { ticket: { type: 'string' }, key: { type: 'string' }, format: { type: 'string', enum: ['geoparquet', 'geojson', 'csv'] } },
} };
export const PROJECT_EXPORT_TICKET = { schema: {
  type: 'object', required: ['ticket', 'key', 'filename', 'size'],
  properties: { ticket: { type: 'string' }, key: { type: 'string' }, filename: { type: 'string' }, size: { type: 'integer', minimum: 0 } },
} };
