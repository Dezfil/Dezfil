"use client";

import { useRouter } from "next/navigation";
import { useRef, useState, type ReactNode } from "react";
import { LeaveDialog } from "../settings/settings-guard";
import { leavingAsks } from "./open-page";
import { unsavedStands } from "./open-saves";

const question = (body: string) => ({ title: "Discard unsaved changes?", body: [body], discard: "Discard changes", keep: "Keep editing" });
const TYPED = "What you typed on this page is not saved.", WAITS = "Your last change on this page is not saved yet.";

/**
 * What is made first and opened then: a new workflow, a new map. Opening it
 * leaves this page, so where something typed stands here that is not saved, or
 * a change waits for the server, the question comes before anything is made.
 * Whoever keeps editing has made nothing; whoever discards is not asked again.
 */
export function useMadePage(): {
  /** Makes it, after the question where there is one. */
  make: (work: () => void) => void;
  /** Opens it. A text can have been refused only while it was made: it is
   * asked about now, and `stay` lets the page go on. */
  open: (address: string, stay: () => void) => void;
  /** The question while it is open. */
  question: ReactNode;
} {
  const router = useRouter();
  const [asked, ask] = useState<{ body: string; go: () => void; stay?: () => void } | null>(null);
  const givenUp = useRef(false);
  const leave = (go: () => void, stay?: () => void) => {
    if (givenUp.current || !leavingAsks()) go();
    else ask({ body: unsavedStands() ? TYPED : WAITS, go, stay });
  };
  return {
    make: (work) => { givenUp.current = false; leave(work); },
    open: (address, stay) => leave(() => router.push(address), stay),
    question: asked && <LeaveDialog message={question(asked.body)} onAnswer={(discard) => {
      ask(null);
      givenUp.current = discard;
      (discard ? asked.go : asked.stay)?.();
    }} />,
  };
}
