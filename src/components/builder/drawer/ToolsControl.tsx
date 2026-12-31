"use client";

import { createPortal } from "react-dom";
import { useSyncExternalStore } from "react";
import chrome from "../MapBuilder.module.css";
import styles from "./ToolsControl.module.css";
import { ToolsIcon } from "../../ui/operation-icons";
import { useBuilderPhone } from "../phone/builder-phone";
import { useWaits } from "../unsaved/use-waits";
import type { RecipeDrawerState } from "./use-recipe-drawer";

const subscribeNever = () => () => {};

/** What the Tools door needs to know: the drawer's own state, the builder's
 * selection, which is the door's context, and whether the width hid the
 * drawer. */
export interface ToolsDoorState {
  state: RecipeDrawerState;
  selectedLayerId: string | null;
  hidden: boolean;
}

/** How the door reads and what a press of it does, wherever it stands.
 *
 * It reads what shows, not the drawer's hand state: a drawer the width hid is
 * not open to the person, and a press brings it back in one step, through the
 * open that keeps its session and its half-filled form, replacing the pane as
 * any hand open does below the limit. With a layer selected it opens with
 * that layer's context, the pre-fill the card's Analyze used to carry; with
 * nothing selected, a plain catalog. */
export function toolsDoor({ state, selectedLayerId, hidden }: ToolsDoorState): { shown: boolean; press: () => void } {
  const shown = state.open && !hidden;
  return {
    shown,
    press: () =>
      shown
        ? state.close()
        : state.open
          ? state.openDrawer()
          : selectedLayerId
            ? state.analyze(selectedLayerId)
            : state.newRecipe(),
  };
}

/**
 * The Tools door in the builder's topbar — the control that replaced
 * *Recipes* and its count at the one-step cutover. It opens the drawer on
 * the catalog with no input context; pressed again it closes it, and the
 * drawer's own focus return lands back here.
 *
 * It portals into the header's own slot, exactly as the index it replaced
 * did: the control belongs to the tools neighbourhood, and the module that
 * composes that neighbourhood mounts it. On a phone there is no header, and
 * the door stands among the buttons over the map (PhoneChrome).
 */
export function ToolsControlPortal(props: ToolsDoorState) {
  const phone = useBuilderPhone();
  const mounted = useSyncExternalStore(
    subscribeNever,
    () => true,
    () => false,
  );
  if (!mounted || phone !== null) return null;
  const slot = document.getElementById("header-actions-left");
  if (!slot) return null;
  return createPortal(<ToolsControl {...props} />, slot);
}

function ToolsControl(props: ToolsDoorState) {
  const { shown, press } = toolsDoor(props), waits = useWaits(), off = waits !== null && !shown;
  return (
    <button
      type="button"
      // The header's own treatment, not a look of its own: this control
      // stands beside Fit to data and Preview and reads as their neighbour.
      className={`${chrome.chromeBtn} ${styles.trigger}`}
      data-tools-control
      aria-label="Tools"
      disabled={off}
      data-hint={off ? waits : "Tools"}
      data-hint-always={off ? "" : undefined}
      aria-pressed={shown}
      onClick={press}
    >
      <ToolsIcon />
      <span className={styles.word}>Tools</span>
    </button>
  );
}
