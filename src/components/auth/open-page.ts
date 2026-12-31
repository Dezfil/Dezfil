"use client";

import { useRouter } from "next/navigation";
import { useCallback } from "react";
import { unsavedStands } from "./open-saves";

/** Opens another page of the app from a card, a row or a button, which are no
 * links to the browser: with the question that a link gets (steps-away.ts)
 * while something typed stands on this page that is not saved. */
export function useOpenPage(): (address: string) => void {
  const router = useRouter();
  return useCallback((address) => {
    if (unsavedStands()) window.location.assign(address);
    else router.push(address);
  }, [router]);
}
