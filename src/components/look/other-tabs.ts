import { normalizeLook, type Look } from "@/lib/look";

/**
 * A look just kept, told to this browser's other tabs. Most of a look waits
 * there until the page is read again; a pick that a page works by, and that
 * somebody turns on for the map they have open beside Settings, does not.
 * Who listens chooses what of it to take. The account is named, since a tab
 * can be a moment behind a change of account.
 */
const CHANNEL = "dezfil:look";
/** This document, which has no use for its own news. */
const HERE = `${Date.now()}:${Math.random()}`;

export function tellOtherTabs(account: string | null, look: Look): void {
  if (account === null || typeof BroadcastChannel === "undefined") return;
  const channel = new BroadcastChannel(CHANNEL);
  channel.postMessage({ from: HERE, account, look });
  channel.close();
}

/** Hears every look another tab kept for this account, until it is ended. */
export function hearOtherTabs(account: string | null, hear: (look: Look) => void): () => void {
  if (account === null || typeof BroadcastChannel === "undefined") return () => {};
  const channel = new BroadcastChannel(CHANNEL);
  channel.onmessage = ({ data }: MessageEvent<{ from?: unknown; account?: unknown; look?: unknown } | null>) => {
    if (data && data.from !== HERE && data.account === account) hear(normalizeLook(data.look));
  };
  return () => channel.close();
}
