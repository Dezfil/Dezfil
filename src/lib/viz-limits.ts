import type { LayerViz } from "./viz";

/**
 * The types that draw every feature of a layer in the browser. Points,
 * lines and areas as they are come from tiles once a layer is past the
 * limits of one drawing, and cells are few whatever they hold, so these are
 * the types a layer can be too large for. The render refuses them past the
 * limits, and the type list switches them off by the same answer.
 */
export const DRAWS_EVERY_FEATURE = ["arc", "line", "cluster", "icon", "heatmap"] as const satisfies readonly LayerViz["type"][];
