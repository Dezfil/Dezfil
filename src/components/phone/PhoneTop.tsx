"use client";

import Link from "next/link";
import type { MouseEvent, ReactNode } from "react";
import { BackIcon } from "../ui/icons";
import { openedFromWithin } from "./came-from";
import styles from "./PhoneTop.module.css";

/**
 * The row at the top of a page that has a phone's whole screen, in place of
 * the bar and the side menu: the way back, and beside it what the page puts
 * there, its name or its tabs.
 */
export function PhoneTop({ back, children }: {
  /** Where Back leads when the page was opened by its address. */
  back: string;
  children: ReactNode;
}) {
  // Back is the browser's own step wherever there is one to take: it leads
  // to where the person came from, and leaves no loop between two pages.
  const step = (event: MouseEvent) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || !openedFromWithin()) return;
    event.preventDefault();
    window.history.back();
  };
  return (
    <div className={styles.top} data-phone-top>
      <Link className={styles.back} href={back} aria-label="Back" onClick={step}>
        <BackIcon />
      </Link>
      {children}
    </div>
  );
}

/** The page's name in the row, cut where it is too long. */
export function PhoneTitle({ children, title }: { children: ReactNode; title?: string }) {
  return (
    <h1 className={styles.title} title={title}>
      <span>{children}</span>
    </h1>
  );
}

/** The card the page's tabs stand in. */
export const phoneTabs = styles.tabs;
