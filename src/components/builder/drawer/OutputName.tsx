"use client";

import { fieldError, FieldLabel, FieldMessage, TextInput } from "../../ui/Field";
import { registeredName } from "./operation-form";
import styles from "./ParameterForm.module.css";

const ID = "recipe-output-name";

/** The Result's Table name: typed as SQL will read it, with what is wrong
 * with it right under it, and the name it is registered as where that
 * differs. The check follows the typing, so it is said politely. */
export function OutputName({ value, problem, onChange, onTakeBack }: {
  value: string;
  problem: string | null;
  onChange: (value: string) => void;
  /** Escape in the field: the name from before the typing. */
  onTakeBack?: (old: string) => void;
}) {
  const registered = registeredName(value);
  return (
    <div className={styles.field}>
      <FieldLabel htmlFor={ID}>Table name</FieldLabel>
      <div className={styles.control}>
        <div className={styles.checked}>
          <TextInput
            {...fieldError(problem, `${ID}-problem`)}
            tier="place"
            id={ID}
            className={`${styles.text} ${styles.outputName}`}
            data-output-name
            value={value}
            onChange={(e) => onChange(e.target.value)}
            onTakeBack={onTakeBack}
          />
          <FieldMessage id={`${ID}-problem`} polite data-name-problem>
            {problem}
          </FieldMessage>
        </div>
        {registered !== value.trim() && registered !== "" && (
          <p className={styles.help}>
            Registered as <strong className={styles.registered}>{registered}</strong>.
          </p>
        )}
      </div>
    </div>
  );
}
