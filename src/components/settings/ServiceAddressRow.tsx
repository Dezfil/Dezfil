"use client";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/Button";
import { Dialog } from "@/components/ui/Dialog";
import { ErrorNote } from "@/components/ui/ErrorNote";
import { fieldError, TextInput } from "@/components/ui/Field";
import { failureMessage } from "./api";
import { addressIsFolder, addressState, addressWords, DATA_LABELS, type AddressRow } from "./data-table";
import { writeInstanceSettings, type InstanceRead } from "./instance-read";
import { useRefusalFocus } from "@/components/ui/use-refusal-focus";
import { inLabels } from "./limits-table";
import { rowRefusals, SAVED_HOLD_MS, WriteRefusal } from "./save-unit";
import { serverSetState, type ReadSetting } from "./server-set";
import { useGuardEntry } from "./settings-guard";
import { LockedField, RowError, SettingRow, ValueText } from "./SettingRows";
import { CardActions, SavedMark, SaveLine } from "./SettingsCard";
import cardStyles from "./SettingsCard.module.css";
import styles from "./DataTab.module.css";

/**
 * A service's address, or the satellite imagery's tile template: its own
 * small form, outside its card's other rows, so the card's Reset never
 * touches it. What is in effect shows above an
 * empty field: a saved address as its scheme and host with Set and
 * Remove, OpenStreetMap's public server or Amazon S3 with Default, or a
 * saved address the instance's key cannot read. An address is pasted
 * whole and kept on Save, never shown again; Remove asks first. Set by
 * the server's environment, the row is the locked field naming its
 * variable, or a folder on the server where the variable names one in
 * place of an address (the template catalogue's), never its path. A tile
 * template in effect that carries a user name or password says under it
 * that nothing is drawn from it.
 *
 * Typed text holds the page as any typed text does, but it never reaches
 * the search: an address may carry a key.
 */
export function ServiceAddressRow({ row, setting, card, onAnswer, labels = DATA_LABELS }: {
  row: AddressRow;
  setting: ReadSetting | undefined;
  /** The card's title, which the leave guard names. */
  card: string;
  onAnswer: (read: InstanceRead) => void;
  /** The labels a refusal's keys are named by: its tab's. */
  labels?: Readonly<Record<string, string>>;
}) {
  const id = useId();
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  // `field`: the address is what was refused, not the request around it.
  const [error, setError] = useState<{ words: string; field: boolean } | null>(null);
  const { form, refused } = useRefusalFocus<HTMLFormElement>();
  const [removing, setRemoving] = useState(false), [removeError, setRemoveError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useGuardEntry(row.id, text !== "" || busy, card);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  if (!setting) return null;

  // Said while the address in effect carries user information, where the
  // row has words for it: a template the imagery is not drawn from.
  const credentials = row.userInformation && (setting.value as { userInformation?: boolean } | null)?.userInformation === true
    ? <RowError id={`${id}-credentials`}>{row.userInformation}</RowError> : null;
  const decided = serverSetState(setting);
  if (decided) {
    return <SettingRow id={row.id} label={row.label} meta={row.meta}>
      <LockedField label={row.name} value={addressWords(row, setting)} mono={!addressIsFolder(setting)} state={decided} />
      {credentials}
    </SettingRow>;
  }

  const state = addressState(row, setting);
  const flash = () => {
    if (timer.current) clearTimeout(timer.current);
    setSaved(true);
    timer.current = setTimeout(() => { timer.current = null; setSaved(false); }, SAVED_HOLD_MS);
  };
  const write = async (value: string | null) => onAnswer(await writeInstanceSettings({ [row.key]: value }));

  async function save(event: FormEvent) {
    event.preventDefault();
    if (busy || !text.trim()) return;
    setBusy(true); setError(null); setSaved(false);
    try {
      await write(text.trim());
      setText("");
      flash();
    } catch (failure) {
      // The server's reason, after the key it names; never the address.
      const message = failureMessage(failure);
      const reason = failure instanceof WriteRefusal ? rowRefusals(message, [row.key])[row.key] : undefined;
      setError({ words: reason ?? (failure instanceof WriteRefusal ? inLabels(message, labels) : message), field: reason !== undefined });
      if (reason !== undefined) refused();
    } finally { setBusy(false); }
  }

  async function remove() {
    setBusy(true); setRemoveError(null);
    try {
      await write(null);
      setRemoving(false);
      flash();
    } catch (failure) { setRemoveError(failureMessage(failure)); }
    finally { setBusy(false); }
  }

  const close = () => { if (!busy) { setRemoving(false); setRemoveError(null); } };
  const errorId = `${id}-error`;
  return <SettingRow id={row.id} label={row.label} meta={row.meta}>
    <form ref={form} className={styles.address} noValidate onSubmit={event => void save(event)}>
      {state.kind !== "none" && <span className={styles.inEffect}>
        {state.kind === "saved" && <ValueText mono>{state.origin}</ValueText>}
        {state.kind === "default" && <ValueText mono={state.mono}>{state.text}</ValueText>}
        <span className={styles.chip}>{state.kind === "default" ? "Default" : "Set"}</span>
        {state.kind !== "default" && <Button variant="quiet" disabled={busy} aria-label={`Remove ${row.name}`}
          onClick={() => { setRemoveError(null); setRemoving(true); }}>Remove</Button>}
        {saved && <SavedMark />}
      </span>}
      {state.kind === "unreadable" && <RowError id={`${id}-unreadable`}>The instance’s encryption key cannot read the saved address. Save it again.</RowError>}
      {credentials}
      <TextInput className={styles.addressField} type="url" inputMode="url" autoComplete="off" spellCheck={false} aria-label={row.name}
        placeholder={row.placeholder} value={text} disabled={busy} {...fieldError(error?.field && error.words, errorId)}
        onChange={event => { setText(event.target.value); setError(null); setSaved(false); }} />
      {state.kind === "none" && saved && <SavedMark />}
      {error && <RowError id={errorId}>{error.words}</RowError>}
      {text !== "" && <SaveLine busy={busy} onCancel={() => { setText(""); setError(null); }} />}
    </form>
    {removing && <Dialog label="Remove the saved address" className={cardStyles.dialog} onClose={close}>
      <h2>Remove the saved address?</h2>
      <p>{row.removal}</p>
      {removeError && <ErrorNote message={removeError} onDismiss={() => setRemoveError(null)} />}
      <CardActions>
        <Button variant="danger" busy={busy} onClick={() => void remove()}>Remove address</Button>
        <Button disabled={busy} onClick={close}>Cancel</Button>
      </CardActions>
    </Dialog>}
  </SettingRow>;
}
