import { TILTED_PITCH } from "../../map/camera-handle";
import { Button } from "../../ui/Button";
import styles from "../StylePanel.module.css";

/** Beside a height on a flat map, where it is seen from above: why it looks
 * like nothing, and the way to see it. The view moves only when somebody asks for it. */
export function TiltOffer({ pitch, onPitch }: { pitch: number; onPitch: (pitch: number, animate?: boolean) => void }) {
  if (pitch > 0) return null;
  return (
    <div className={styles.tiltOffer}>
      <p className={styles.sectionHint}>Heights are hard to see on a flat map.</p>
      <Button onClick={() => onPitch(TILTED_PITCH, true)}>Tilt the map</Button>
    </div>
  );
}
