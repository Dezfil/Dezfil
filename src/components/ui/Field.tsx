"use client";

import {
  useState,
  type HTMLAttributes,
  type InputHTMLAttributes,
  type ReactNode,
  type Ref,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
} from "react";
import { CheckIcon, ChevronIcon, WarnIcon } from "./icons";
import type { ControlSize } from "./Button";
import { takesBack, type TakesBack } from "./take-back";
import styles from "./Field.module.css";

/** The shared field look and the one focus treatment, for a surface
 * whose geometry is its own — a composer's textarea, a 24px inline field —
 * and which therefore composes the class rather than taking a component.
 * Adopting the class is adopting the contract; re-deriving the border,
 * radius and focus locally is what this ends. */
export const fieldClass = styles.field;

function withField(className?: string) {
  return className ? `${styles.field} ${className}` : styles.field;
}

/** The kit's two heights, and `place`: a form with a height of its own
 * sets it in its own stylesheet, and the kit states none. In the builder on
 * a phone every size is a finger high. */
export type FieldSize = ControlSize | "place";

/** A field that is only shown, not to be copied: quiet ink on the held
 * ground. A field to copy is `readOnly` alone and keeps full ink. */
type Held = { "data-held"?: boolean };

/** `tier`, not `size`: the native size attribute means something else on
 * an input and a select. */
type InputProps = InputHTMLAttributes<HTMLInputElement> & Held & TakesBack & {
  ref?: Ref<HTMLInputElement>;
  tier?: FieldSize;
};

export function TextInput({ tier = "compact", className, accepted, whole, onTakeBack, onCancel, part, ...rest }: InputProps) {
  return (
    <input
      {...rest}
      {...takesBack(rest, { accepted, whole, onTakeBack, onCancel, part })}
      type={rest.type ?? "text"}
      data-asks-focus={rest.autoFocus || undefined}
      data-size={tier}
      className={withField(className)}
    />
  );
}

export function NumberInput({
  tier = "compact",
  className,
  accepted,
  whole,
  onTakeBack,
  onCancel,
  part,
  ...rest
}: InputProps) {
  return (
    <input
      {...rest}
      {...takesBack(rest, { accepted, whole, onTakeBack, onCancel, part })}
      type="number"
      inputMode="decimal"
      data-size={tier}
      className={withField(className)}
    />
  );
}

/** The field in a box of its own look: a `FieldBox`, a list that opens, the
 * search on the map. It draws nothing, and takes a typed change back on
 * Escape like every field of the kit. */
export function BoxInput({ accepted, whole, onTakeBack, onCancel, part, ...rest }: InputHTMLAttributes<HTMLInputElement> & TakesBack & {
  ref?: Ref<HTMLInputElement>;
}) {
  return <input {...rest} {...takesBack(rest, { accepted, whole, onTakeBack, onCancel, part })} />;
}

/** The one dropdown: a real `<select>` in a frame with a drawn caret. The
 * class goes on the frame and sets width, height, corners and text size;
 * the dropdown fills it, and its padding stays the kit's. Every other
 * attribute, `data-attn` for a choice still to be made included, goes on
 * the element itself. */
export function Select({
  tier = "compact",
  className,
  children,
  ...rest
}: SelectHTMLAttributes<HTMLSelectElement> & {
  ref?: Ref<HTMLSelectElement>;
  tier?: FieldSize;
}) {
  return (
    <span
      data-size={tier}
      className={className ? `${styles.dropdown} ${className}` : styles.dropdown}
    >
      <select {...rest} className={`${styles.field} ${styles.choice}`}>
        {children}
      </select>
      <span className={styles.caret} aria-hidden>
        <ChevronIcon />
      </span>
    </span>
  );
}

export function Textarea({
  className,
  accepted,
  whole,
  onTakeBack,
  onCancel,
  part,
  ...rest
}: TextareaHTMLAttributes<HTMLTextAreaElement> & TakesBack & {
  ref?: Ref<HTMLTextAreaElement>;
}) {
  return <textarea {...rest} {...takesBack(rest, { accepted, whole, onTakeBack, onCancel, part })} className={withField(className)} />;
}

/** The frame around a sign, a field and perhaps a key hint: a search, a
 * picker's people. The `BoxInput` inside it is a direct child and
 * draws nothing of its own; the frame shows its focus, its error and that
 * it is held. `inner` is a row that touches the edge of a sheet: it has no
 * edge, and its ring is drawn inside it. */
export function FieldBox({
  as = "div",
  inner,
  className,
  children,
  ...rest
}: HTMLAttributes<HTMLElement> & {
  /** `label` where a press on the sign should reach the field. */
  as?: "div" | "label";
  inner?: boolean;
}) {
  const wears = className ? `${styles.box} ${className}` : styles.box;
  return as === "label" ? (
    <label {...rest} data-inner={inner || undefined} className={wears}>
      {children}
    </label>
  ) : (
    <div {...rest} data-inner={inner || undefined} className={wears}>
      {children}
    </div>
  );
}

/** The name above a field. A `<label>` when it is told its field, else the
 * words inside a `<label>` that already wraps the field. `note` is what
 * explains and is not the name: "optional", a unit. */
export function FieldLabel({
  htmlFor,
  id,
  note,
  className,
  children,
}: {
  htmlFor?: string;
  id?: string;
  note?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  const wears = className ? `${styles.label} ${className}` : styles.label;
  const words = (
    <>
      {children}
      {note !== undefined && note !== null && note !== false && <> <small>{note}</small></>}
    </>
  );
  return htmlFor ? (
    <label id={id} htmlFor={htmlFor} className={wears}>
      {words}
    </label>
  ) : (
    <span id={id} className={wears}>
      {words}
    </span>
  );
}

/** What a message is about, apart from the name it quotes: "A table named
 * “a” already exists" and the same about “ab” are one message. */
const gist = (words: string) => words.replace(/[“"][^”"]*[”"]/g, "“”");

/** What is wrong with one field, under it, outside its `<label>` (the
 * field's name must not grow by the message). The field names it with
 * `fieldError`.
 *
 * After a press it is announced at once. `polite` is for a check that
 * follows typing or leaving the field: it is announced once and in turn,
 * and a name typed on, still taken, is not announced again. */
export function FieldMessage({
  id,
  polite = false,
  className,
  children,
  ...data
}: {
  id: string;
  polite?: boolean;
  className?: string;
  /** The message, or nothing. */
  children: string | null | undefined;
} & Record<`data-${string}`, string | boolean | undefined>) {
  const words = children || null;
  const [said, setSaid] = useState<string | null>(null);
  if (polite && (said === null ? words !== null : words === null || gist(words) !== gist(said))) {
    setSaid(words);
  }
  return (
    <>
      {words && (
        <p
          {...data}
          id={id}
          role={polite ? undefined : "alert"}
          className={className ? `${styles.message} ${className}` : styles.message}
        >
          <WarnIcon />
          <span>{words}</span>
        </p>
      )}
      {/* No role of its own: a page's status line stays the only status. */}
      {polite && (
        <span className={styles.said} aria-live="polite" aria-atomic>
          {said}
        </span>
      )}
    </>
  );
}

/** What a field in error says of itself: invalid, and described by its
 * message, beside whatever else describes it. */
export function fieldError(
  message: string | null | undefined | false,
  messageId: string,
  ...describedBy: (string | false | null | undefined)[]
): { "aria-invalid"?: true; "aria-describedby"?: string } {
  const ids = [message ? messageId : null, ...describedBy].filter(Boolean);
  return {
    "aria-invalid": message ? true : undefined,
    "aria-describedby": ids.length ? ids.join(" ") : undefined,
  };
}

/** One checkbox for the whole application. The label is associated
 * by wrapping, so the text is part of the control's target and its
 * accessible name. */
export function Checkbox({
  label,
  className,
  ...rest
}: Omit<InputHTMLAttributes<HTMLInputElement>, "type"> & {
  ref?: Ref<HTMLInputElement>;
  /** Omit only where an ancestor already labels the control. */
  label?: ReactNode;
}) {
  return (
    <label
      className={className ? `${styles.check} ${className}` : styles.check}
      data-disabled={rest.disabled || undefined}
    >
      <span className={styles.checkWrap}>
        <input {...rest} type="checkbox" className={styles.checkInput} />
        <span className={styles.checkBox} aria-hidden>
          <CheckIcon />
        </span>
      </span>
      {label}
    </label>
  );
}
