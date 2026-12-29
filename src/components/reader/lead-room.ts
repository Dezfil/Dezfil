/** How far the widget column gives way to what the reader's page says over
 * the map, where a window is too narrow for both side by side
 * (MapReader.module.css). As a ref: it measures the box while it stands there. */
export function leadRoom(box: HTMLElement | null): (() => void) | undefined {
  if (!box || typeof ResizeObserver === "undefined") return;
  const { style } = document.body;
  const measured = new ResizeObserver(() => {
    const height = Math.ceil(box.getBoundingClientRect().height);
    style.setProperty("--reader-lead", `${height ? height + GAP : 0}px`);
  });
  measured.observe(box);
  return () => {
    measured.disconnect();
    style.removeProperty("--reader-lead");
  };
}
const GAP = 8;
