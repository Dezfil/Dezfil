"use client";

import { useCallback, useLayoutEffect, useState } from "react";
import { builderPhoneNow } from "../builder/phone/builder-phone";
import { readEntry, writeEntry } from "../phone/entry-memory";
import { panelId, tabId } from "../ui/Tabs";

/** The three parts of the page. A wide window shows them side by side, and a
 * phone one at a time. */
export const CONSOLE_PARTS = ["sources", "query", "results"] as const;
export type ConsolePart = (typeof CONSOLE_PARTS)[number];

/** Names the tabs and their panels. */
export const PARTS_GROUP = "sql-part";

const KEPT = "dezfilSqlPart";

export const focusTab = (part: ConsolePart): void =>
  document.getElementById(tabId(PARTS_GROUP, part))?.focus({ preventScroll: true });

const DOOR = "dezfilSqlTable";

/** Whether a phone loads the page again that opened with this table: the entry
 * says so from the first time on. */
export function phoneReopens(table: string): boolean {
  if (builderPhoneNow() === null) return false;
  const again = readEntry(DOOR) === table;
  writeEntry(DOOR, table);
  return again;
}

/** The part to open with: the one this entry was left on. A result is not
 * kept, so Results would be empty, and the text it came from is shown. */
export function firstPart(kept: unknown): ConsolePart {
  const part = CONSOLE_PARTS.find((one) => one === kept);
  return part === undefined || part === "results" ? "query" : part;
}

/**
 * The part a phone shows. It is kept in a wide window too, and what is done
 * on the page moves it: so a page that gets narrow opens on what was asked
 * for last.
 */
export function useConsolePart(onPhone: boolean): { part: ConsolePart; show: (part: ConsolePart) => void; restore: () => void } {
  const [part, setPart] = useState<ConsolePart>("query");
  const show = useCallback((next: ConsolePart) => {
    setPart(next);
    if (builderPhoneNow() !== null) writeEntry(KEPT, next);
  }, []);
  const restore = useCallback(() => setPart(firstPart(readEntry(KEPT))), []);

  // A part that closes takes the focus with it: the open part's tab has it
  // then, and the phone's keyboard goes down.
  useLayoutEffect(() => {
    if (!onPhone) return;
    const active = document.activeElement;
    const closed = CONSOLE_PARTS.some((one) => one !== part && document.getElementById(panelId(PARTS_GROUP, one))?.contains(active));
    if (!closed) return;
    // First out of the field: the tabs are not drawn while a phone on its side
    // has its keyboard up, and what is not drawn takes no focus.
    (active as HTMLElement | null)?.blur();
    focusTab(part);
  }, [part, onPhone]);

  return { part, show, restore };
}
