import type { ReactNode } from "react";
import { panelId, tabId } from "../ui/Tabs";
import { PARTS_GROUP, type ConsolePart } from "./console-parts";
import styles from "./SqlConsole.module.css";

/**
 * One part of the SQL page. In a wide window it is not there: its card
 * stands where the page puts it. On a phone it is the panel of its tab. A
 * closed one is out of sight and out of reach, whatever the styles of
 * something in it say (a map's credit shows itself), and stays mounted, at
 * its full size, so that the editor keeps its place and a map its picture.
 */
export function ConsolePanel({ of, open, phone, children }: {
  of: ConsolePart;
  open: ConsolePart;
  phone: boolean;
  children: ReactNode;
}) {
  const tab = phone
    ? { role: "tabpanel", id: panelId(PARTS_GROUP, of), "aria-labelledby": tabId(PARTS_GROUP, of), "data-open": of === open || undefined, inert: of !== open }
    : {};
  return <div className={styles.part} data-part={of} {...tab}>{children}</div>;
}
