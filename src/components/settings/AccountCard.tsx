"use client";
import { useId, useRef } from "react";
import type { Account } from "@/lib/metadata/accounts";
import { DISPLAY_NAME_EVENT } from "@/components/UserBadge";
import { fieldError, TextInput } from "@/components/ui/Field";
import { ErrorNote } from "@/components/ui/ErrorNote";
import { PERSON_NAME_LIMIT, tooLong } from "@/components/name-limit";
import { PasswordCard } from "./PasswordCard";
import { PasswordField } from "./PasswordField";
import { AccountPicture } from "./AccountPicture";
import { currentPasswordRefusal, settingsWrite } from "./api";
import { SaveUnit, type Value } from "./save-unit";
import { useSaveUnit, useUnitFocus } from "./use-save-unit";
import { useLiveValue } from "./live-values";
import { cardFormClass, LabelledField, Note, SaveLine, SettingsCard } from "./SettingsCard";
import styles from "./SettingsCard.module.css";

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const normal = (email: Value | undefined) => String(email ?? "").trim().toLowerCase();

/** The account as a save unit: every field is typed text, kept on Save. A
 * changed email takes the current password with it; the password is never
 * kept. A taken email and a wrong password stand under their fields; what
 * else the server refuses is the card's. With a sign-in
 * service the name is all there is to type: the email is the service's. */
function accountUnit(account: Account, external: boolean): SaveUnit {
  const unit: SaveUnit = new SaveUnit({
    title: "Account",
    controls: external ? [{ key: "name", kind: "text" }] : [{ key: "name", kind: "text" }, { key: "email", kind: "text" }, { key: "currentPassword", kind: "text" }],
    kept: external ? { name: account.name } : { name: account.name, email: account.email, currentPassword: "" },
    refusals: { email_taken: "email", current_password_required: "currentPassword" },
    validate: values => {
      const problems: Record<string, string> = {};
      const name = String(values.name ?? ""), long = tooLong(name, PERSON_NAME_LIMIT);
      if (!name.trim()) problems.name = "Enter a display name.";
      else if (long) problems.name = long;
      if (external) return problems;
      const email = String(values.email ?? "").trim();
      if (!email) problems.email = "Enter your email address.";
      else if (!EMAIL.test(email)) problems.email = "Enter an email address like name@example.com.";
      else if (normal(email) !== normal(unit.snapshot.kept.email) && !values.currentPassword) {
        problems.currentPassword = "Enter your current password to change your email.";
      }
      return problems;
    },
    write: async patch => {
      const kept = unit.snapshot.kept, values = unit.snapshot.values;
      const changingEmail = normal(values.email) !== normal(kept.email);
      const currentPassword = changingEmail ? String(patch.currentPassword ?? values.currentPassword ?? "") : "";
      const { account: updated } = await settingsWrite<{ account: Account }>("/api/account", "PATCH", {
        name: String(values.name ?? ""), ...(changingEmail ? { email: String(values.email ?? ""), currentPassword } : {}),
      }).catch((failure: unknown) => { throw currentPasswordRefusal(failure, currentPassword); });
      window.dispatchEvent(new CustomEvent(DISPLAY_NAME_EVENT, { detail: updated.name }));
      const saved: Record<string, Value> = external ? { name: updated.name } : { name: updated.name, email: updated.email, currentPassword: "" };
      return saved;
    },
  });
  return unit;
}

/** The person's own account: their picture, kept as soon as it is chosen
 * and apart from the typed fields; display name, the SQL name, email (a
 * changed email asks for the current password), then Change password on
 * its own button. Save and Cancel show only while a field differs from
 * what was saved; no Reset, since an account has no defaults. With a sign-in
 * service the email is read-only, there is no password to change, and one line
 * leads to the service's own page, once its address is read. */
export function AccountCard({ account, external = false, service = null }: { account: Account; external?: boolean; service?: string | null }) {
  const ids = useId();
  const form = useRef<HTMLFormElement>(null);
  const [unit, card] = useSaveUnit("account", () => accountUnit(account, external));
  useUnitFocus(form, card.focus);
  const changingEmail = !external && normal(card.values.email) !== normal(card.kept.email);
  const text = (key: string) => String(card.values[key] ?? "");
  // The search finds these rows by what the fields hold now; the passwords never report.
  useLiveValue("set-display-name", text("name"));
  useLiveValue("set-email", external ? account.email : text("email"));
  const nameError = tooLong(text("name"), PERSON_NAME_LIMIT) ?? card.errors.name;
  const invalid = (key: string) => fieldError(key === "name" ? nameError : card.errors[key], `${ids}-${key}-error`);
  return <SettingsCard id="account" title="Account" headingId="account-heading">
    <AccountPicture account={account} />
    <form ref={form} className={cardFormClass} noValidate onSubmit={event => { event.preventDefault(); unit.save(); }}>
      <LabelledField id="set-display-name" label="Display name" inputId={`${ids}-name`} saved={card.saved.includes("name")}
        error={nameError} errorId={`${ids}-name-error`}>
        <TextInput id={`${ids}-name`} data-unit-key="name" value={text("name")} accepted={String(card.kept.name ?? "")} required autoComplete="name"
          disabled={card.busy} {...invalid("name")} onChange={event => unit.edit("name", event.target.value)} />
      </LabelledField>
      <p id="set-sql-name" className={styles.sqlName}><span>SQL name</span><code>{account.sqlName}</code></p>
      <Note>Your SQL name stays the same when you change your name or email.</Note>
      {external ? <LabelledField id="set-email" label="Email" inputId={`${ids}-email`} rule="Your email comes from the sign-in service.">
        <TextInput id={`${ids}-email`} type="email" value={account.email} readOnly data-held autoComplete="email" />
      </LabelledField> : <LabelledField id="set-email" label="Email" inputId={`${ids}-email`} saved={card.saved.includes("email")}
        error={card.errors.email} errorId={`${ids}-email-error`}>
        <TextInput id={`${ids}-email`} data-unit-key="email" type="email" value={text("email")} accepted={String(card.kept.email ?? "")} required autoComplete="email"
          disabled={card.busy} {...invalid("email")} onChange={event => {
            // The current password goes with the change it was asked for.
            if (normal(event.target.value) === normal(card.kept.email) && text("currentPassword")) unit.edit("currentPassword", "");
            unit.edit("email", event.target.value);
          }} />
      </LabelledField>}
      {changingEmail && <PasswordField label="Current password to change email" unitKey="currentPassword" value={text("currentPassword")}
        onChange={value => unit.edit("currentPassword", value)} disabled={card.busy} error={card.errors.currentPassword} />}
      {card.note && <ErrorNote message={card.note.message} onRetry={card.note.retry ? () => unit.retry() : undefined} onDismiss={() => unit.dismiss()} />}
      {card.saveLine && <SaveLine busy={card.busy} onCancel={() => unit.cancel()} />}
    </form>
    {!external && <PasswordCard />}
    {service && <Note>Manage the account you sign in with at <a href={service} rel="noreferrer" className={styles.link}>{new URL(service).host}</a>. Signing out of Dezfil may leave you signed in there. On a shared computer, sign out there too.</Note>}
  </SettingsCard>;
}
