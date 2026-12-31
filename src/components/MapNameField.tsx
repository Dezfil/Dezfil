"use client";

import { useId } from "react";
import { FieldLabel, TextInput } from "./ui/Field";
import styles from "./MapNameField.module.css";

/** Asks for the name of a map that is about to be published without one:
 * the present name filled in, to type over or to keep. Enter is for the name
 * alone: a key pressed in a field never makes a map public. */
export function MapNameField({ value, accepted, disabled, onChange, onEnter }: {
  value: string;
  /** The name the map has. */
  accepted: string;
  disabled: boolean;
  onChange: (name: string) => void;
  onEnter?: () => void;
}) {
  const id = useId();
  return (
    <div className={styles.name}>
      <FieldLabel htmlFor={id}>Name</FieldLabel>
      <TextInput id={id} value={value} accepted={accepted} disabled={disabled} aria-describedby={`${id}-why`}
        onFocus={event => event.currentTarget.select()}
        onChange={event => onChange(event.target.value)}
        onKeyDown={event => { if (event.key === "Enter") onEnter?.(); }} />
      <small id={`${id}-why`}>Readers see it on the map and in their browser&apos;s tab.</small>
    </div>
  );
}
