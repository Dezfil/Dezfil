/** A reader's window on a map's docked timeline, as the widget values of a
 * map and of a published view take it. `none` names the map it does nothing
 * on. */
export function timelineWindow(none: string) {
  return {
    type: ["object", "null"],
    description:
      "The reader's window on the map's docked timeline, " +
      "in place of the stored one. The layer and the field " +
      `are the docked ones, never stated here; on ${none} it does nothing. ` +
      "Omitted or null, the stored window counts.",
    properties: {
      min: {
        type: ["string", "null"],
        description:
          "ISO-8601 time, e.g. '2024-03-01T08:30:00'; null is an open end.",
      },
      max: {
        type: ["string", "null"],
        description:
          "ISO-8601 time, no earlier than `min`; null is an open end.",
      },
    },
    required: ["min", "max"],
  };
}
