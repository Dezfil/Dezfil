import { useViewOnly } from "./view-only";
import styles from "./WorkflowCanvas.module.css";

/** A workflow with nothing on it: how to begin, for whoever may add to it. */
export function EmptyCanvas() {
  const viewOnly = useViewOnly();
  return (
    <p className={styles.emptyNote} data-canvas-empty>
      <b>No nodes yet</b>
      {viewOnly ? "This workflow is empty." : "Drag a table from Sources onto the canvas, then a tool from Tools."}
    </p>
  );
}
