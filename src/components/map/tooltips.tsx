"use client";

import { createContext, useState, useSyncExternalStore } from "react";
import { hasFinePointer } from "@/lib/pointer";
import { createPreferenceStore } from "../builder/preference-store";
import { TooltipIcon } from "../ui/icons";
import { StageButton } from "./StageStack";

/**
 * Whether a map shows its tooltips, the fields of what the pointer is over.
 * The page around the map says so and the tooltip itself listens, so the
 * canvas knows nothing of it: the color under the pointer, the pop-up on a
 * click and drawing go on as they are.
 */
export const TooltipsShown = createContext(true);

/** Unset means shown: only somebody who hid them has something stored. The
 * key is one that goes at sign-out, so nobody else at this browser gets it. */
const hiddenStore = createPreferenceStore("dezfil:map-tooltips-hidden");
const keepShown = (shown: boolean) => hiddenStore.write(!shown);

/** The choice for the maps of the app: one person's, in this browser, for
 * every map. It is no part of a map, so nobody else gets it. */
export function useTooltipChoice(): readonly [shown: boolean, choose: (shown: boolean) => void] {
  const hidden = useSyncExternalStore(hiddenStore.subscribe, hiddenStore.read, () => false);
  return [!hidden, keepShown];
}

/** Whether there is a pointer that can rest on something. */
export function useCanPoint(): boolean {
  const [can] = useState(() => typeof window !== "undefined" && hasFinePointer());
  return can;
}

/** The button for it. Under a finger there is no tooltip to hide, and no
 * button. */
export function TooltipButton({ shown, onChange }: { shown: boolean; onChange: (shown: boolean) => void }) {
  if (!useCanPoint()) return null;
  return (
    <StageButton
      action={shown ? "Hide tooltips" : "Show tooltips"}
      icon={<TooltipIcon crossed={!shown} />}
      onClick={() => onChange(!shown)}
    />
  );
}
