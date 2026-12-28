"use client";
import { useId, useState } from "react";
import { fieldError, TextInput } from "@/components/ui/Field";
import { IconButton } from "@/components/ui/IconButton";
import { EyeIcon, EyeOffIcon } from "@/components/ui/icons";
import { LabelledField } from "./SettingsCard";
import styles from "./SettingsCard.module.css";

export function PasswordField({ label, value, onChange, disabled, newPassword = false, shortest, unitKey, error }: {
  label: string; value: string; onChange: (value: string) => void; disabled?: boolean; newPassword?: boolean;
  /** A new password's fewest characters, named under it once known. */
  shortest?: number;
  /** The save unit's key, when a unit moves focus to it. */
  unitKey?: string;
  /** What is wrong with it, said under it. */
  error?: string | null;
}) {
  const id = useId(), [shown, setShown] = useState(false);
  const rule = newPassword && shortest !== undefined ? `At least ${shortest} characters.` : undefined;
  return <LabelledField label={label} inputId={id} error={error} errorId={`${id}-error`}
    rule={rule} ruleId={`${id}-rule`}>
    <div className={styles.password}>
      <TextInput id={id} type={shown ? "text" : "password"} autoComplete={newPassword ? "new-password" : "current-password"}
        value={value} onChange={event => onChange(event.target.value)} disabled={disabled} required
        data-unit-key={unitKey} {...fieldError(error, `${id}-error`, rule && `${id}-rule`)} />
      <IconButton action={shown ? "Hide password" : "Show password"} aria-pressed={shown} disabled={disabled}
        icon={shown ? <EyeOffIcon /> : <EyeIcon />} onClick={() => setShown(!shown)} />
    </div>
  </LabelledField>;
}
