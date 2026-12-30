import { useSyncExternalStore } from "react";

const never = () => () => {};
/** The editor's own test for the computer whose keys say ⌘. */
const onMac = () => /Mac|iPhone|iPad/.test(navigator.platform);

/** Whether the person's computer has a ⌘ key; null until the page runs in
 * their browser, so that no wrong key is shown before. */
export function useOnMac(): boolean | null {
  return useSyncExternalStore<boolean | null>(never, onMac, () => null);
}
