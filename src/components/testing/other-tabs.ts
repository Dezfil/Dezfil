import type { Look } from "@/lib/look";

/**
 * This browser's other tabs, for a suite that has one document: what the page
 * tells them, and a look one of them kept told to the page. Messages arrive at
 * once rather than on a later turn, so a test needs no waiting.
 */
export function otherTabs() {
  const open = new Set<FakeChannel>();
  const heard: { account: unknown; look: unknown }[] = [];
  class FakeChannel {
    onmessage: ((event: { data: unknown }) => void) | null = null;
    constructor(readonly name: string) { open.add(this); }
    postMessage(data: { account: unknown; look: unknown }) {
      heard.push({ account: data.account, look: data.look });
      for (const channel of [...open]) if (channel !== this && channel.name === this.name) channel.onmessage?.({ data });
    }
    close() { open.delete(this); }
  }
  const real = globalThis.BroadcastChannel;
  globalThis.BroadcastChannel = FakeChannel as unknown as typeof BroadcastChannel;
  return {
    heard,
    listening: () => open.size,
    say: (account: string, look: Look) => {
      for (const channel of [...open]) channel.onmessage?.({ data: { from: "another tab", account, look } });
    },
    uninstall: () => { globalThis.BroadcastChannel = real; },
  };
}
