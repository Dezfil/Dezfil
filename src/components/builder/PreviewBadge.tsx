import { useStageRoom } from "../map/use-stage-room";
import styles from "./MapBuilder.module.css";

/** Over the map while a slider's quick drawing stands in for the layer. */
export function PreviewBadge() {
  const room = useStageRoom();
  return <div className={styles.previewBadge} ref={room.hold("preview")}>Approximate preview</div>;
}
