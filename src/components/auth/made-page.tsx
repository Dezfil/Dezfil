"use client";

import { useRouter } from "next/navigation";
import { useRef, useState, type ReactNode } from "react";
import { LeaveDialog } from "../settings/settings-guard";
import { unsavedStands } from "./open-saves";

const QUESTION = {
  title: "Discard unsaved changes?", body: ["What you typed on this page is not saved."],
  discard: "Discard changes", keep: "Keep editing",
};

/**
 * What is made first and opened then: a new workflow, a new map. Opening it
 * leaves this page, so where something typed stands here that is not saved the
 * question comes before anything is made. Whoever keeps editing has made
 * nothing; whoever discards is not asked again.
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
  const [asked, ask] = useState<{ go: () => void; stay?: () => void } | null>(null);
  const givenUp = useRef(false);
  const leave = (go: () => void, stay?: () => void) => {
    if (givenUp.current || !unsavedStands()) go();
    else ask({ go, stay });
  };
  return {
    make: (work) => { givenUp.current = false; leave(work); },
    open: (address, stay) => leave(() => router.push(address), stay),
    question: asked && <LeaveDialog message={QUESTION} onAnswer={(discard) => {
      ask(null);
      givenUp.current = discard;
      (discard ? asked.go : asked.stay)?.();
    }} />,
  };
}
