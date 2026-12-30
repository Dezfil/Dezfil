/** The colour of data, before anything has computed: `--data-1`. */
export const DATA_INK = "#12939a";

/**
 * The one ink a feature preview draws in: the colour of data, which is no
 * colour of the interface. The person's Color does not set it, nor the
 * palette an admin chose for new layers: a kept picture could follow neither.
 * The map takes a concrete colour, so the token is read where the preview
 * stands when the features land.
 */
export function previewInk(host: Element | null): string {
  if (!host || typeof window === "undefined" || typeof window.getComputedStyle !== "function") return DATA_INK;
  return window.getComputedStyle(host).getPropertyValue("--data-1").trim() || DATA_INK;
}
