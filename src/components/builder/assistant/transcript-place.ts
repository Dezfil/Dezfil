import { useLayoutEffect, useRef, type RefObject } from "react";

const TRANSCRIPT = "[data-transcript]", OWN_PLACE = "[data-limit-note]";

/** Something new was said: the conversation shows its end. Not while the limit
 * message stands there, which keeps a place of its own. */
export function followEnd(transcript: HTMLElement | null) {
  if (transcript && !transcript.querySelector(OWN_PLACE)) transcript.scrollTo({ top: transcript.scrollHeight });
}

/**
 * The place of the limit message, whose first line says why nothing was sent.
 * As it appears, and again as its rows come, the conversation shows its end,
 * but never more of it than from that line on. From then on the message stays
 * where the person has it: what a Cancel finishes comes in above it, and the
 * button under their finger may not move away for that.
 */
export function useLimitNotePlace(note: RefObject<HTMLElement | null>, rowsRead: boolean) {
  /** How far below the transcript's upper edge it begins. */
  const place = useRef(0);
  useLayoutEffect(() => {
    const transcript = note.current?.closest<HTMLElement>(TRANSCRIPT);
    if (!transcript) return;
    const keep = () => { place.current = below(note, transcript); };
    transcript.scrollTo({ top: Math.min(transcript.scrollTop + below(note, transcript), transcript.scrollHeight - transcript.clientHeight) });
    keep();
    transcript.addEventListener("scroll", keep);
    return () => transcript.removeEventListener("scroll", keep);
  }, [note, rowsRead]);
  // After every drawing: the message is drawn with the conversation around it.
  useLayoutEffect(() => {
    const transcript = note.current?.closest<HTMLElement>(TRANSCRIPT);
    if (!transcript) return;
    const moved = below(note, transcript) - place.current;
    if (Math.abs(moved) < 1) return;
    transcript.scrollTo({ top: transcript.scrollTop + moved });
    place.current = below(note, transcript);
  });
}
const below = (note: RefObject<HTMLElement | null>, transcript: HTMLElement) =>
  note.current ? note.current.getBoundingClientRect().top - transcript.getBoundingClientRect().top : 0;
