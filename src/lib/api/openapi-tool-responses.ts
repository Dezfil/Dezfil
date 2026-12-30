/** Existing route responses made explicit for the MCP response contract. */

/** What each change of a drawn shape answers about the map's history. */
export const HISTORY_STEP_SCHEMA = {
  type: ['object', 'null'],
  description: 'The step this change made in a map\'s history: `mapId` is that map, and `id` names the step to undo_change. Null when no history holds it: the map or the drawn layer is gone, the caller may no longer change that map, or nothing changed.',
  properties: { mapId: { type: 'string' }, id: { type: 'string' } },
  required: ['mapId', 'id'],
};
export const SKETCH_ROW_COUNT_RESPONSE = {
  description: 'The remaining row count after the feature change, and its history step.',
  content: { 'application/json': { schema: { type: 'object', properties: { rowCount: { type: 'integer', minimum: 0 }, historyStep: HISTORY_STEP_SCHEMA }, required: ['rowCount', 'historyStep'] } } },
};
export const QUERY_EXPORT_TICKET = { schema: {
  type: 'object', required: ['ticket', 'key', 'format'],
  properties: { ticket: { type: 'string' }, key: { type: 'string' }, format: { type: 'string', enum: ['geoparquet', 'geojson', 'csv'] } },
} };
export const PROJECT_EXPORT_TICKET = { schema: {
  type: 'object', required: ['ticket', 'key', 'filename', 'size'],
  properties: { ticket: { type: 'string' }, key: { type: 'string' }, filename: { type: 'string' }, size: { type: 'integer', minimum: 0 } },
} };
