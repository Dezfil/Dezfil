"use client";
import { useId, useRef } from "react";
import { fieldError, Select, Textarea, TextInput } from "@/components/ui/Field";
import { ErrorNote } from "@/components/ui/ErrorNote";
import { forgotLine, LANDING_PAGES } from "@/components/auth/entry-settings";
import { keptValues, writeInstanceSettings } from "./instance-read";
import { SaveUnit, type Value } from "./save-unit";
import { unitControlFor, type ReadSetting } from "./server-set";
import { useSaveUnit, useUnitFocus } from "./use-save-unit";
import { useLiveValue } from "./live-values";
import { cardFormClass, LabelledField, Note, ResetSlot, SaveLine, SettingsCard } from "./SettingsCard";
import { generalRow, SIGN_IN_CARD } from "./general-table";
import cardStyles from "./SettingsCard.module.css";

const MESSAGE = generalRow("signInMessage");
const CONTACT = generalRow("lostPasswordContact");
const LANDING = generalRow("landingPage");

const KEYS = ["signInMessage", "lostPasswordContact", "landingPage"] as const;
type SignInValues = Readonly<Record<(typeof KEYS)[number], Value>>;

/** The Sign-in card: the message on the sign-in page, who to ask about a
 * lost password (its line previewed as it is typed), and the page people
 * land on after signing in. The message and the contact wait for Save;
 * the landing page is kept as it is chosen. Admins edit and may reset it
 * to no message, the built-in line and Home; members see it disabled. */
export function SignInCard(props: { admin: true; settings: Readonly<Record<string, ReadSetting>> } | { admin: false; values: SignInValues }) {
  return props.admin ? <AdminSignIn settings={props.settings} /> : <MemberSignIn values={props.values} />;
}

function signInUnit(settings: Readonly<Record<string, ReadSetting>>): SaveUnit {
  return new SaveUnit({
    title: SIGN_IN_CARD.title,
    controls: KEYS.map(key => unitControlFor(settings[key])),
    kept: Object.fromEntries(KEYS.map(key => [key, settings[key].value as Value])),
    write: async patch => keptValues(await writeInstanceSettings(patch), KEYS),
  });
}

function AdminSignIn({ settings }: { settings: Readonly<Record<string, ReadSetting>> }) {
  const root = useRef<HTMLElement>(null);
  const [unit, card] = useSaveUnit(SIGN_IN_CARD.id, () => signInUnit(settings));
  useUnitFocus(root, card.focus);
  useLiveValue(MESSAGE.id, String(card.values.signInMessage ?? ""));
  useLiveValue(CONTACT.id, String(card.values.lostPasswordContact ?? ""));
  return <SettingsCard ref={root} id={SIGN_IN_CARD.id} title={SIGN_IN_CARD.title} headingId="sign-in-heading" head={<ResetSlot unit={unit} card={card} />}>
    <form className={cardFormClass} noValidate onSubmit={event => { event.preventDefault(); unit.save(); }}>
      <SignInFields values={card.values as SignInValues} kept={card.kept as SignInValues} disabled={card.busy} saved={card.saved} errors={card.errors}
        onText={(key, value) => unit.edit(key, value)} onChoose={(key, value) => unit.choose(key, value)} />
      {card.note && <ErrorNote message={card.note.message} onRetry={card.note.retry ? () => unit.retry() : undefined} onDismiss={() => unit.dismiss()} />}
      {card.saveLine && <SaveLine busy={card.busy} onCancel={() => unit.cancel()} />}
    </form>
  </SettingsCard>;
}

function MemberSignIn({ values }: { values: SignInValues }) {
  return <SettingsCard id={SIGN_IN_CARD.id} title={SIGN_IN_CARD.title} headingId="sign-in-heading">
    <SignInFields values={values} disabled />
    <Note>Only admins can change the sign-in settings.</Note>
  </SettingsCard>;
}

function SignInFields({ values, kept, disabled, saved = [], errors = {}, onText, onChoose }: {
  values: SignInValues;
  /** What is saved, which Escape brings back; nothing where the card is only shown. */
  kept?: SignInValues;
  disabled: boolean;
  saved?: readonly string[];
  errors?: Readonly<Record<string, string>>;
  onText?: (key: string, value: string) => void;
  onChoose?: (key: string, value: string) => void;
}) {
  const ids = useId();
  const id = (key: string) => `${ids}-${key}`;
  const invalid = (key: string) => fieldError(errors[key], `${id(key)}-error`);
  const text = (key: string) => String(values[key as keyof SignInValues] ?? "");
  const old = (key: string) => kept && String(kept[key as keyof SignInValues] ?? "");
  const marks = (key: string) => ({ saved: saved.includes(key), error: errors[key], errorId: `${id(key)}-error` });
  return <>
    <LabelledField id={MESSAGE.id} label={MESSAGE.label} inputId={id("message")} {...marks("signInMessage")}
      rule="Anyone who opens the sign-in page can read it.">
      <Textarea id={id("message")} data-unit-key="signInMessage" rows={3} maxLength={280} value={text("signInMessage")} accepted={old("signInMessage")}
        disabled={disabled} readOnly={!onText} {...invalid("signInMessage")} onChange={onText && (event => onText("signInMessage", event.target.value))} />
    </LabelledField>
    <LabelledField id={CONTACT.id} label={CONTACT.label} inputId={id("contact")} {...marks("lostPasswordContact")}
      rule={`Shown as “${forgotLine(text("lostPasswordContact"))}”`}>
      <TextInput id={id("contact")} data-unit-key="lostPasswordContact" placeholder="an admin" maxLength={120} value={text("lostPasswordContact")} accepted={old("lostPasswordContact")}
        disabled={disabled} readOnly={!onText} {...invalid("lostPasswordContact")} onChange={onText && (event => onText("lostPasswordContact", event.target.value))} />
    </LabelledField>
    <LabelledField id={LANDING.id} label={LANDING.label} inputId={id("landing")} {...marks("landingPage")}>
      <Select id={id("landing")} className={cardStyles.pick} data-unit-key="landingPage" value={text("landingPage") || "home"} disabled={disabled}
        {...invalid("landingPage")} onChange={onChoose && (event => onChoose("landingPage", event.target.value))}>
        {LANDING_PAGES.map(page => <option key={page.value} value={page.value}>{page.label}</option>)}
      </Select>
    </LabelledField>
  </>;
}
