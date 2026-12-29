"use client";

import { useState } from "react";

/**
 * The answer to a start was lost. Nothing on the page claims that nothing
 * ran, and nothing on it starts a run a second time: a look at the runs is
 * the way to find out, and one that could not read them has found nothing
 * out. A run that is going takes the refusal away.
 */
export const UNCONFIRMED = "unconfirmed_start";
export const UNCONFIRMED_TITLE = "Couldn’t confirm that the run started";

const FOUND = {
  nothing_yet: "It may be running. Look again before you start another.",
  no_run: "No run is going right now. The steps show their last results.",
  unread: "The runs could not be read, so it may still be running. Look again before you start another.",
};

/** `look` answers whether the runs were read. */
export function useLookAgain(look: () => Promise<boolean>) {
  const [looks, setLooks] = useState(0);
  const [found, setFound] = useState<keyof typeof FOUND>("nothing_yet");
  const [busy, setBusy] = useState(false);
  return {
    looks,
    busy,
    text: FOUND[found],
    again: () => {
      if (busy) return;
      setBusy(true);
      const settle = (read: boolean) => { setFound(read ? "no_run" : "unread"); setBusy(false); setLooks((n) => n + 1); };
      look().then(settle, () => settle(false));
    },
  };
}
