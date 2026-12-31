/**
 * Signing out ends every tab of the browser, not only the one it is pressed
 * in. Before it does, that tab asks the others whether they have work that
 * would be lost: a change on its way, or a file being uploaded.
 */
export const OPEN_WORK_CHANNEL = "dezfil:open-work";
/** How long the others have to answer. A message between tabs takes a few
 * milliseconds, and a tab the browser has put to sleep never answers. */
const ANSWER_MS = 200;

type Message = { ask: string; from: string } | { busy: string };

/** A page hears its own question too, and does not answer it. */
const PAGE = Math.random().toString(36).slice(2);

const channel = (): BroadcastChannel | null => {
  try { return typeof BroadcastChannel === "undefined" ? null : new BroadcastChannel(OPEN_WORK_CHANNEL); } catch { return null; }
};

/** Answers the other tabs for as long as this page stands; the returned
 * function ends it. */
export function answerOtherTabs(busy: () => boolean): () => void {
  const line = channel();
  if (!line) return () => {};
  line.onmessage = ({ data }: MessageEvent<Message>) => {
    if ("ask" in data && data.from !== PAGE && busy()) line.postMessage({ busy: data.ask } satisfies Message);
  };
  return () => line.close();
}

/** Whether another tab has such work. */
export async function otherTabsBusy(): Promise<boolean> {
  const line = channel();
  if (!line) return false;
  const id = Math.random().toString(36).slice(2);
  try {
    return await new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => resolve(false), ANSWER_MS);
      line.onmessage = ({ data }: MessageEvent<Message>) => {
        if (!("busy" in data) || data.busy !== id) return;
        clearTimeout(timer);
        resolve(true);
      };
      line.postMessage({ ask: id, from: PAGE } satisfies Message);
    });
  } finally { line.close(); }
}
