import { useCallback, useEffect, useLayoutEffect, useRef, type RefObject } from "react";

const TRANSCRIPT = "[data-transcript]";
type Part = RefObject<HTMLElement | null>;

/** What keeps a place of its own in the conversation: a card that waits for its
 * answer, or else the limit message. */
const ownPlace = (transcript: HTMLElement) =>
  transcript.querySelector<HTMLElement>("[data-card-place]") ?? transcript.querySelector<HTMLElement>("[data-limit-note]");

/** Something new was said: the conversation shows its end. */
export function followEnd(transcript: HTMLElement | null) {
  if (transcript && !ownPlace(transcript)) transcript.scrollTo({ top: transcript.scrollHeight });
}

/**
 * The place of a part whose first line has to be read: a card's says what the
 * person agrees to, the limit message's why nothing was sent. As it appears,
 * and again with `news` of it, the conversation shows its end, but never more
 * of it than from that line on. From then on the part stays where the person
 * has it: what comes in above it may not move a button away from under their
 * finger. Gives back the first of the two, for whoever has another reason.
 */
export function useOwnPlace(part: Part, news?: unknown): () => void {
  /** How far below the transcript's upper edge it begins. */
  const place = useRef(0);
  const show = useCallback(() => {
    const transcript = transcriptOf(part);
    if (!transcript) return;
    if (ownPlace(transcript) === part.current) {
      transcript.scrollTo({ top: Math.min(transcript.scrollTop + below(part, transcript), transcript.scrollHeight - transcript.clientHeight) });
    }
    place.current = below(part, transcript);
  }, [part]);
  useLayoutEffect(show, [show, news]);
  useLayoutEffect(() => {
    const transcript = transcriptOf(part);
    if (!transcript) return;
    const keep = () => { place.current = below(part, transcript); };
    transcript.addEventListener("scroll", keep);
    return () => transcript.removeEventListener("scroll", keep);
  }, [part]);
  // After every drawing: the part is drawn with the conversation around it.
  useLayoutEffect(() => {
    const transcript = transcriptOf(part);
    if (!transcript) return;
    const moved = below(part, transcript) - place.current;
    if (Math.abs(moved) < 1) return;
    if (ownPlace(transcript) === part.current) transcript.scrollTo({ top: transcript.scrollTop + moved });
    place.current = below(part, transcript);
  });
  return show;
}

/** The same for a card, which is also shown from its first line when the
 * conversation gets another size: a phone is turned, its sheet rises. */
export function useCardPlace(card: Part, news?: unknown) {
  const show = useOwnPlace(card, news);
  useEffect(() => {
    const transcript = transcriptOf(card);
    if (!transcript || typeof ResizeObserver === "undefined") return;
    const sizes = new ResizeObserver(show);
    sizes.observe(transcript);
    return () => sizes.disconnect();
  }, [card, show]);
}

const transcriptOf = (part: Part) => part.current?.closest<HTMLElement>(TRANSCRIPT) ?? null;
const below = (part: Part, transcript: HTMLElement) =>
  part.current ? part.current.getBoundingClientRect().top - transcript.getBoundingClientRect().top : 0;
