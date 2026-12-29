"use client";

import type { LastChange } from "../sharing/LastChanged";
import { HeadAttribution } from "../sharing/HeadAttribution";
import { useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import styles from "@/components/builder/MapBuilder.module.css";
import { PathOwnerMark } from "@/components/sharing/PeopleMarks";
import type { PersonLabel } from "@/components/sharing/people";

const subscribeNever = () => () => {};

/**
 * The non-renaming object tail: the table detail's name in the
 * breadcrumb, reference row 8 — the same bold text as the builder's
 * tail but no button, no rename, no hover invitation. The route's path
 * contribution stays the page's own concern.
 */
export function PlainCrumbTail({
  name,
  owner,
  facts,
  openMap = false,
}: {
  name: string;
  /** An open map's name: no section stands before it, so no separator either,
   * and it has the header's room. */
  openMap?: boolean;
  /** The item's owner: named beside it when it is someone else's. */
  owner?: PersonLabel | null;
  facts?: LastChange;
}) {
  const mounted = useSyncExternalStore(
    subscribeNever,
    () => true,
    () => false,
  );
  if (!mounted) return null;
  const slot = document.getElementById("header-crumb-slot");
  if (!slot) return null;
  return createPortal(
    <span className={styles.crumbTail}>
      {!openMap && <span className={styles.crumbSep}>/</span>}
      <span className={openMap ? `${styles.plainName} ${styles.mapName}` : styles.plainName} title={openMap ? name : undefined}>{name}</span>
      <PathOwnerMark owner={owner} />
      {facts && <HeadAttribution value={facts} />}
    </span>,
    slot,
  );
}
