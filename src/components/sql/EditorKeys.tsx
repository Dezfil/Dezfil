"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { IconButton } from "../ui/IconButton";
import { KeyboardIcon } from "../ui/icons";
import { popoverTriggerProps, usePopoverDismiss } from "../ui/Popover";
import { useAnchored } from "./use-anchored";
import { useOnMac } from "./use-on-mac";
import styles from "./EditorBar.module.css";

/** What the keys do. Completing a name is Ctrl Space on every computer. */
const KEYS: readonly (readonly [does: string, key: string, everywhere?: true])[] = [
  ["Run the query, or only what is selected", "Enter"],
  ["Search the tables", "K"],
  ["Comment a line", "/"],
  ["Complete a name", "Ctrl Space", true],
];

/** The keyboard button of the editor's bar and the short list it opens over
 * the bar. The list has the focus while it is open, so that a screen reader
 * reads it. */
export function EditorKeys() {
  const [open, setOpen] = useState(false);
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const mod = useOnMac() ? "⌘" : "Ctrl";
  const close = useCallback(() => setOpen(false), []);
  usePopoverDismiss({ open, onClose: close, contentRef: list, triggerRef: trigger });
  const pos = useAnchored(open, trigger, list, { side: "above" });
  // Only what has its place can take the focus: until then it is hidden.
  const placed = pos !== null;
  useEffect(() => {
    if (open && placed) list.current?.focus();
  }, [open, placed]);

  return (
    <>
      <IconButton
        ref={trigger}
        className={styles.keysButton}
        action="Keyboard shortcuts"
        icon={<KeyboardIcon />}
        onClick={() => setOpen((o) => !o)}
        {...popoverTriggerProps(id, open)}
      />
      {open && createPortal(
        <div
          ref={list}
          id={id}
          className={styles.keysList}
          role="dialog"
          aria-label="Keyboard shortcuts"
          tabIndex={-1}
          style={pos ? { top: pos.top, left: pos.left } : { top: 0, left: 0, visibility: "hidden" }}
          onKeyDown={(e) => {
            if (e.key !== "Tab") return;
            // The list stands at the end of the document: Tab goes on from
            // the button that opened it.
            trigger.current?.focus();
            close();
          }}
        >
          <dl>
            {KEYS.map(([does, key, everywhere]) => (
              <div key={does}>
                <dt>{does}</dt>
                <dd>{everywhere ? key : `${mod} ${key}`}</dd>
              </div>
            ))}
          </dl>
        </div>,
        document.body,
      )}
    </>
  );
}
