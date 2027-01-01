/**
 * Why a result cannot become a layer, as the server's layer validation says
 * it. The SQL page has a shorter sentence of its own beside the result.
 *
 * This module imports nothing on purpose, so that a client component may read
 * the sentence without reaching for the engine.
 */
export const NOT_MAPPABLE_COPY =
  "To become a layer, a result needs a geometry column with points, lines or " +
  "polygons. This one has none. A function such as ST_Point makes one.";

/** The same of a layer that had one: its table was replaced by one without
 * shapes, or its query was changed under it. `mayChoose`: the reader can give
 * such a table its shapes back, on its page. */
export const lostGeometryCopy = (mayChoose: boolean): string =>
  "This layer has nothing to draw any more: its query returns no geometry. " +
  (mayChoose
    ? "If its table still has coordinates, open the table in Data and use Set geometry. Otherwise change the layer’s query."
    : "Change the layer’s query.");
