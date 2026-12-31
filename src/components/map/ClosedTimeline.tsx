import type { Layer } from "@/lib/metadata/maps";
import { allDates, type TimeFilterLine } from "@/lib/closed-timeline";
import type { LayerFilter } from "@/lib/viz";
import { offWhile } from "../document-states/waiting";
import { Button } from "../ui/Button";
import styles from "./ClosedTimeline.module.css";

/** The two ways back from a closed timeline, which only an author has. */
export interface TimeFilterActions {
  onOpen: (layerId: string, field: string) => void;
  onFilters: (layer: Layer, filters: LayerFilter[]) => unknown;
}

/** Tells the stage how high the strip at its foot is, for what stands above
 * it: a closed timeline's words take one line or, on a narrow stage, four. */
export function tellHeight(dock: HTMLElement): () => void {
  const stage = dock.parentElement;
  if (!stage || typeof ResizeObserver === "undefined") return () => {};
  const sizes = new ResizeObserver(() => stage.style.setProperty("--strip", `${dock.offsetHeight}px`));
  sizes.observe(dock);
  return () => {
    sizes.disconnect();
    stage.style.removeProperty("--strip");
  };
}

/** In the timeline's place, what its window still holds back: the dates that
 * show, a layer to a line, and the ways to open it and to show all dates. Both
 * change the map, so they are off while `waits` says why it takes none. */
export function ClosedTimeline({ lines, waits = null, onOpen, onFilters }: TimeFilterActions & { lines: TimeFilterLine[]; waits?: string | null }) {
  return (
    <div className={styles.lines} role="status" data-testid="closed-timeline">
      {lines.map((line) => (
        <div key={`${line.layer.id} ${line.field}`} className={styles.line}>
          <p className={styles.words}>
            <strong title={line.layer.name}>{line.layer.name}</strong> shows only {line.dates}.
          </p>
          <span className={styles.ways}>
            {line.opens && <Button variant="quiet" {...offWhile(waits)} onClick={() => onOpen(line.layer.id, line.field)}>Open timeline</Button>}
            <Button variant="quiet" {...offWhile(waits)} onClick={() => void onFilters(line.layer, allDates(line))}>Show all dates</Button>
          </span>
        </div>
      ))}
    </div>
  );
}
