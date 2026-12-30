/**
 * Why a result cannot become a layer, as the server's layer validation says
 * it. The SQL page has a shorter sentence of its own beside the result.
 *
 * This module imports nothing on purpose, so that a client component may read
 * the sentence without reaching for the engine.
 */
export const NOT_MAPPABLE_COPY =
  "A layer needs a geometry column. This result has none, so it cannot " +
  "become a layer, but it can still be saved as a dataset. Add geometry " +
  "with a spatial function (e.g. ST_Point) if you want it on the map.";
