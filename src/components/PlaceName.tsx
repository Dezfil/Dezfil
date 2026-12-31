"use client";

import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type RefObject } from "react";
import { createPortal } from "react-dom";
import { fieldError, FieldMessage, TextInput } from "./ui/Field";
import { EDGE_PAD, GAP } from "./ui/hint-placement";
import type { PlaceEdit } from "./use-place-edit";
import styles from "./PlaceName.module.css";

/** As wide as the message can get: the stylesheet's own measure. */
const WIDEST = 220;

/**
 * A name edited in its place: on a card, in the path, in a page's heading; a
 * project's note too. Leaving it or Enter saves it, Escape ends the edit. One
 * that is too long or was not taken stays with the reason under it, which
 * comes and goes with the text it is about; too long, Enter keeps the field.
 * Refused after Enter it has the cursor again, unless that is elsewhere by now.
 */
export function PlaceName({ label, edit: { edit, long, type, leave, close }, part, className, onKeyDown }: {
  label: string;
  edit: PlaceEdit;
  /** Which part of the page's document it is, where it is one that others change as well. */
  part?: string;
  /** The place and the size, the place's own. */
  className?: string;
  /** For a place that answers to keys itself, such as a card that is a link. */
  onKeyDown?: (event: KeyboardEvent<HTMLInputElement>) => void;
}) {
  const field = useRef<HTMLInputElement>(null);
  const messageId = useId();
  const problem = edit?.problem ?? null, words = long ?? problem;
  const entered = useRef(false), refusedAfterEnter = useRef(problem !== null && !!edit?.byKey);
  useLayoutEffect(() => {
    const nowhere = document.activeElement === null || document.activeElement === document.body;
    if (refusedAfterEnter.current && nowhere) field.current?.focus();
  }, []);
  return (
    <>
      <TextInput
        ref={field}
        tier="place"
        className={className}
        value={edit?.text ?? ""}
        autoFocus={problem === null}
        aria-label={label}
        part={part}
        {...fieldError(words, messageId)}
        onClick={(event) => event.stopPropagation()}
        onChange={(event) => type(event.target.value)}
        onBlur={() => leave(entered.current)}
        onKeyDown={(event) => {
          onKeyDown?.(event);
          if (event.key !== "Enter" || long) return;
          entered.current = true;
          event.currentTarget.blur();
        }}
        onCancel={close}
      />
      <Beneath field={field} id={messageId}>{words}</Beneath>
    </>
  );
}

/** The message under a field that stands in a line of its own: over what is
 * below it, and never cut by the card or the header around the field. */
function Beneath({ field, id, children }: { field: RefObject<HTMLElement | null>; id: string; children: string | null }) {
  const [at, setAt] = useState<{ left: number; top: number } | null>(null);
  const shown = children !== null;
  useLayoutEffect(() => {
    if (!shown) return;
    const place = () => {
      const box = field.current?.getBoundingClientRect();
      if (box) setAt({ left: Math.max(EDGE_PAD, Math.min(box.left, window.innerWidth - WIDEST - EDGE_PAD)), top: box.bottom + GAP });
    };
    place();
    window.addEventListener("resize", place);
    document.addEventListener("scroll", place, true);
    return () => {
      window.removeEventListener("resize", place);
      document.removeEventListener("scroll", place, true);
    };
  }, [shown, field]);
  if (typeof document === "undefined") return null;
  return createPortal(
    // A press on it is not one on the card its field stands in.
    <div className={styles.beneath} style={{ left: at?.left, top: at?.top }} onClick={(event) => event.stopPropagation()}>
      <FieldMessage id={id} polite className={styles.words}>{children}</FieldMessage>
    </div>,
    document.body,
  );
}
