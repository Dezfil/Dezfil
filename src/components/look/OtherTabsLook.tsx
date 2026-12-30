"use client";

import { useEffect } from "react";
import { lookAttributes, type Look } from "@/lib/look";
import { useSignedInSqlName } from "../sharing/signed-in";
import { hearOtherTabs } from "./other-tabs";

/** The picks a page works by, and so takes from another tab at once. */
const AT_ONCE = ["data-look-layerpanel", "data-look-datacards"] as const;

function take(root: Element, look: Look): void {
  const attributes = lookAttributes(look);
  for (const name of AT_ONCE) {
    const value = attributes[name];
    if (value === undefined) root.removeAttribute(name);
    else root.setAttribute(name, value);
  }
}

/** Puts what another tab picked on this document's root, on every page of the
 * workspace and for as long as it lives: whoever reads a pick there later,
 * such as a layer opened long after, finds the one that holds. It draws
 * nothing itself. */
export function OtherTabsLook() {
  const account = useSignedInSqlName();
  useEffect(() => hearOtherTabs(account, (look) => take(document.documentElement, look)), [account]);
  return null;
}
