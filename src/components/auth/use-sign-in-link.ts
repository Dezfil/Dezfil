"use client";
import { useEffect, useReducer, useRef } from "react";
import { askWhetherItWorks, linkPage, NO_LINK_YET, secretIn } from "./link-state";

/** The sign-in link in this page's address, and what is known of it. Another
 * link pasted into the tab changes only the part after the #, which loads no
 * page: it is asked about like the first one. */
export function useSignInLink(opened: boolean) {
  const [page, tell] = useReducer(linkPage, NO_LINK_YET);
  const rounds = useRef(0);
  useEffect(() => {
    if (!opened) return;
    let asking: AbortController | undefined, left = false;
    const open = () => {
      asking?.abort();
      const secret = secretIn(window.location.hash), round = ++rounds.current;
      tell({ happened: "opened", round, secret });
      if (!secret) return;
      asking = new AbortController();
      void askWhetherItWorks(secret, asking).then(found => { if (!left) tell({ happened: "answered", round, ...found }); });
    };
    open();
    window.addEventListener("hashchange", open);
    return () => { left = true; window.removeEventListener("hashchange", open); asking?.abort(); };
  }, [opened]);
  return { ...page, refused: () => tell({ happened: "refused", round: page.round }) };
}
