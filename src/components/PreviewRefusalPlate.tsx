"use client";

import { InfoIcon } from "./ui/icons";
import styles from "./TablePreviewMap.module.css";

/** Why the preview map draws nothing, stated on its own plate. */
export function PreviewRefusalPlate({ reason }: { reason?: string }) {
  return (
    <div className={styles.notice} data-preview-refusal="">
      <p className={styles.refusal}>
        <InfoIcon />
        <span>{reason}</span>
      </p>
    </div>
  );
}
