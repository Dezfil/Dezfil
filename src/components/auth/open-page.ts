"use client";

import { useRouter } from "next/navigation";
import { useCallback } from "react";
import { asksItself } from "./kept-traversals";
import { unsavedStands } from "./open-saves";

/** Whether leaving this page by a link would be asked about: something typed
 * stands on it that is not saved, or the page has a question of its own, as
 * while a change of a workflow waits for a server that does not answer. */
export const leavingAsks = (): boolean => asksItself() || unsavedStands();

/** Opens another page of the app from a card, a row or a button, which are no
 * links to the browser: with the question that a link gets (steps-away.ts). */
export function useOpenPage(): (address: string) => void {
  const router = useRouter();
  return useCallback((address) => {
    if (leavingAsks()) window.location.assign(address);
    else router.push(address);
  }, [router]);
}
