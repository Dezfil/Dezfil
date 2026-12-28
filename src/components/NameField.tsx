"use client";

import { useEffect, useId, useRef } from "react";
import { readApiFailure } from "./api";
import { fieldError, FieldLabel, FieldMessage, TextInput } from "./ui/Field";
import styles from "./NameField.module.css";

/** Why something could not be named: the name itself (`name`), or the
 * request around it, a lost connection or a failed download. Only the
 * first is the field's to show. */
export interface NamingProblem {
  words: string;
  name: boolean;
}

/** A name refused before it is sent. */
export const badName = (words: string): NamingProblem => ({ words, name: true });

/** A refused answer, with its cause: the name is all the person typed, so
 * a request that is not valid, or a name already taken, is about it. */
export async function namingRefusal(response: Response): Promise<NamingProblem> {
  const { code, message } = await readApiFailure(response);
  return { words: message, name: code === "invalid_request" || code === "name_taken" };
}

/**
 * The field that names a new thing, with what is wrong under it. A refused
 * name marks the field and takes the focus back to it; a request that
 * failed says so in the same place and leaves the field alone. Each
 * problem is a new object, so the same refusal twice moves the focus twice.
 */
export function NameField({
  label,
  value,
  problem = null,
  maxLength,
  disabled,
  autoFocus,
  spellCheck,
  selects = false,
  className,
  onChange,
  onEnter,
}: {
  label: string;
  value: string;
  problem?: NamingProblem | null;
  maxLength?: number;
  disabled?: boolean;
  autoFocus?: boolean;
  spellCheck?: boolean;
  /** Mark the whole name as the field takes the focus. */
  selects?: boolean;
  /** The place of the field in its dialog; its size too, where that is its own. */
  className?: string;
  onChange: (value: string) => void;
  onEnter?: () => void;
}) {
  const messageId = useId();
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (problem?.name) input.current?.focus();
  }, [problem]);
  return (
    <div className={className ?? styles.place}>
      <label className={styles.field}>
        <FieldLabel>{label}</FieldLabel>
        <TextInput
          ref={input}
          tier="place"
          className={styles.input}
          autoFocus={autoFocus}
          spellCheck={spellCheck}
          value={value}
          maxLength={maxLength}
          disabled={disabled}
          {...fieldError(problem?.name && problem.words, messageId)}
          onChange={(event) => onChange(event.target.value)}
          onKeyDown={onEnter && ((event) => {
            if (event.key === "Enter") onEnter();
          })}
          onFocus={selects ? (event) => event.currentTarget.select() : undefined}
        />
      </label>
      <FieldMessage id={messageId}>{problem?.words}</FieldMessage>
    </div>
  );
}
