import { vi } from "vitest";

/** One of the browser's stores, in memory. */
export function memoryStore(): Storage {
  const data = new Map<string, string>();
  return {
    get length() { return data.size; },
    getItem: (key) => data.get(key) ?? null, setItem: (key, value) => { data.set(key, String(value)); }, removeItem: (key) => { data.delete(key); },
    key: (index) => [...data.keys()][index] ?? null, clear: () => data.clear(),
  };
}

/** A browser's store for all tabs and its store for this tab, both empty. */
export function installStores(): { all: Storage; tab: Storage } {
  const stores = { all: memoryStore(), tab: memoryStore() };
  vi.stubGlobal("localStorage", stores.all);
  vi.stubGlobal("sessionStorage", stores.tab);
  return stores;
}

export const keysOf = (store: Storage): string[] => Array.from({ length: store.length }, (_, index) => store.key(index)!);
/** All that can be read in a store, names too. */
export const readable = (store: Storage): string => keysOf(store).map((key) => `${key}=${store.getItem(key)}`).join("\n");
