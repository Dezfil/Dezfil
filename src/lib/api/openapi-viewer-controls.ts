/** The optional controls of a published page, as an answer names them and as a
 * call may state them. The two differ in a control that pages no longer have:
 * a program that still states it is not refused, and none is told of it. */
const CONTROLS = {
  tilt: { type: "boolean", description: "The 3D tilt toggle." },
  fit: { type: "boolean", description: "The fit-to-data button." },
  tooltips: {
    type: "boolean",
    description:
      "Whether the page opens with tooltips: the fields of what the pointer is over. A click opens the pop-up either way.",
  },
  tooltipButton: {
    type: "boolean",
    description:
      "The button that hides and shows the tooltips. Without it they stay as the page opened. It never stands on a " +
      "device without a mouse or another fine pointer.",
  },
  basemap: {
    type: "boolean",
    description:
      "The basemap picker. The page's cards take the tone of the basemap a reader picks, so without it readers " +
      "keep the mode the map opens in.",
  },
  coords: { type: "boolean", description: "The cursor coordinate readout in the attribution strip." },
};

const NEVER_LISTED =
  "Zoom and point-north are never listed: a published map a reader cannot navigate reads as broken, so they are " +
  "not the author's to remove.";

export const VIEWER_CONTROLS_SCHEMAS = {
  ViewerControls: {
    type: "object",
    description: `Which optional reader controls a publication exposes, and whether it opens with tooltips, each of them stated. ${NEVER_LISTED}`,
    properties: CONTROLS,
  },
  ViewerControlsInput: {
    type: "object",
    description:
      `Which optional reader controls a publication is to expose, and whether it opens with tooltips. ${NEVER_LISTED} Publishing and the preview read a member left out as true; a save of the settings leaves it as it is.`,
    properties: {
      ...CONTROLS,
      theme: {
        type: "boolean",
        deprecated: true,
        description:
          "Accepted and ignored: published pages have no light and dark button any more. A set that states nothing " +
          "but this counts as no set at all. No answer names it.",
      },
    },
  },
};
