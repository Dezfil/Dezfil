"use client";

import { usePathname } from "next/navigation";
import styles from "@/app/(workspace)/layout.module.css";
import { useOpenMap } from "./open-map";
import { useInstanceName } from "./path-model";

/** The instance's name beside the wordmark: a chip only when the instance is named — never an empty pill.
 * Over an open map it leaves its room to the map's name.
 * Lives in the workspace shell, so the published viewer never mounts
 * it. */
export function InstanceChip() {
  const name = useInstanceName();
  const openMap = useOpenMap(usePathname());
  if (!name || openMap) return null;
  return (
    <span className={styles.instChip} title="This instance">
      <span className={styles.crumbText}>{name}</span>
    </span>
  );
}
