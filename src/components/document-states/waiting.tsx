"use client";

import { createContext, useContext, useRef, type ButtonHTMLAttributes, type KeyboardEvent, type ReactNode } from "react";
import { isHeldPress } from "../ui/Menu";
import { useHeld } from "./use-held";
import styles from "./waiting.module.css";

/**
 * A document that takes no more changes, and the settings that would change
 * it. They keep what they show and take nothing: the settings, the lists they
 * offer and the colors stay to be read. What only opens or closes a part of
 * the panel goes on working.
 */

const Held = createContext(false);

/** What turns off a button that would change the document, and says why. */
export const offWhile = (waits: string | null) =>
  waits === null ? {} : { disabled: true, "data-hint": waits, "data-hint-always": "" };

/** Turns off every control inside while `waits` says why. */
export function HeldSettings({ waits, children }: { waits: string | null; children: ReactNode }) {
  const region = useRef<HTMLFieldSetElement>(null), held = useHeld(waits, region);
  return (
    <fieldset ref={region} className={styles.region} disabled={held} data-held={held || undefined}>
      <Held.Provider value={held}>{children}</Held.Provider>
    </fieldset>
  );
}

/** A button that changes nothing of the document, such as a section's heading
 * that folds it: it works among settings that are held, where the browser
 * turns off every real button. */
export function ReadingButton({ children, onClick, ...rest }: Omit<ButtonHTMLAttributes<HTMLButtonElement>, "onClick" | "type"> & {
  onClick: () => void;
  [data: `data-${string}`]: string | undefined;
}) {
  const held = useContext(Held);
  if (!held) return <button type="button" {...rest} onClick={onClick}>{children}</button>;
  const { className, "aria-expanded": expanded, "aria-label": label } = rest;
  return (
    <div role="button" tabIndex={0} className={className} aria-expanded={expanded} aria-label={label} data-hint={rest["data-hint"]} data-hint-always={rest["data-hint-always"]}
      onClick={onClick}
      onKeyDown={(event: KeyboardEvent) => {
        if (event.key !== "Enter" && event.key !== " ") return;
        event.preventDefault();
        if (!isHeldPress(event)) onClick();
      }}>
      {children}
    </div>
  );
}
