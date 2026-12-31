"use client";

import { useCallback, useEffect, useId, useState, type ReactNode } from "react";
import home from "../projects/ProjectHome.module.css";
import { pause } from "../server-wait";
import { Button } from "../ui/Button";
import { Dialog } from "../ui/Dialog";
import { typedParts } from "../ui/typed-parts";
import { unsavedKnown } from "../unsaved-note";
import { askedPages, notTaken, savesOpen, sendSaves, workOn } from "./open-saves";
import { answerOtherTabs, otherTabsBusy } from "./other-tabs";
import { STEP_WAIT_MS } from "./steps-away";

const LOOK_MS = 50;

/** What signing out would drop here and in the other tabs, a sentence each. */
async function lostBySigningOut(pageAsked: boolean): Promise<string[]> {
  const here = pageAsked ? null
    : savesOpen() ? "Your last change is not saved yet. Signing out drops it."
    : notTaken() ? "A change on this page could not be saved. Signing out drops it."
    : unsavedKnown() ? "Something on this page is not saved. Signing out drops it." : null;
  const upload = workOn() ? "A file is still being uploaded. Signing out stops it." : null;
  const tabs = await otherTabsBusy() ? "Another tab of this browser has something that is not saved, or a file that is still being uploaded. Signing out ends that too." : null;
  return [here, upload, tabs].filter((line) => line !== null);
}

/**
 * Whether the session may end now. Signing out ends the document, and with it
 * whatever is not stored: so what waits is sent, and gets a while to arrive;
 * a page with typed text asks its own question; and where something would
 * still be lost, here or in another tab, the person is asked. All of it comes
 * before the session ends, so who stays finds the page as it was.
 */
export function useMaySignOut(): { may: () => Promise<boolean>; question: ReactNode } {
  const [asking, setAsking] = useState<{ lines: string[]; answer: (go: boolean) => void } | null>(null);
  const said = useId();
  // Signing out in another tab leaves no field here, so what is typed in one
  // is not on its way: it counts wherever the cursor is.
  useEffect(() => answerOtherTabs(() => savesOpen() || notTaken() || workOn() || unsavedKnown() || typedParts().length > 0), []);

  const may = useCallback(async (): Promise<boolean> => {
    sendSaves();
    const until = Date.now() + STEP_WAIT_MS;
    while (savesOpen() && Date.now() < until) await pause(LOOK_MS);
    const own = await askedPages();
    if (own === false) return false;
    const lines = await lostBySigningOut(own !== null);
    if (!lines.length) return true;
    return new Promise((resolve) => setAsking({ lines, answer: (go) => { setAsking(null); resolve(go); } }));
  }, []);

  const question = asking && (
    <Dialog label="Sign out without saving?" describedBy={said} className={home.dialog} onClose={() => asking.answer(false)}>
      <div className={home.dialogHead}>
        <strong>Sign out without saving?</strong>
        <small id={said}>{asking.lines.join(" ")}</small>
      </div>
      <div className={home.dialogFoot}>
        <Button variant="quiet" onClick={() => asking.answer(false)}>Stay signed in</Button>
        <Button variant="danger" onClick={() => asking.answer(true)}>Sign out anyway</Button>
      </div>
    </Dialog>
  );
  return { may, question };
}
