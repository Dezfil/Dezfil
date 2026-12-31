"use client";
import { useId, useRef } from "react";
import { INSTANCE_NAME_EVENT } from "@/components/shell/path-model";
import { fieldError, TextInput } from "@/components/ui/Field";
import { ErrorNote } from "@/components/ui/ErrorNote";
import { PERSON_NAME_LIMIT, tooLong } from "@/components/name-limit";
import { keptValues, writeInstanceSettings } from "./instance-read";
import { SaveUnit, type Value } from "./save-unit";
import { unitControlFor, type ReadSetting } from "./server-set";
import { useSaveUnit, useUnitFocus } from "./use-save-unit";
import { useLiveValue } from "./live-values";
import { cardFormClass, LabelledField, Note, SaveLine, SettingsCard } from "./SettingsCard";
import { generalRow, INSTANCE_CARD } from "./general-table";

const NAME = generalRow("instanceName");

/** The Instance card: this instance's name, beside the wordmark and in
 * browser titles. Admins edit it; members see it disabled. It has no
 * Reset: an instance's own name has nothing to return to. */
export function WorkspaceCard(props: { admin: true; setting: ReadSetting } | { admin: false; name: string | null }) {
  return props.admin ? <AdminInstance setting={props.setting} /> : <MemberInstance name={props.name} />;
}

function instanceUnit(setting: ReadSetting): SaveUnit {
  return new SaveUnit({
    title: INSTANCE_CARD.title, controls: [unitControlFor(setting, { reset: false })], kept: { instanceName: setting.value as Value },
    write: async patch => {
      const kept = keptValues(await writeInstanceSettings(patch), ["instanceName"]);
      // The header's chip and the browser title follow what was kept.
      window.dispatchEvent(new CustomEvent(INSTANCE_NAME_EVENT, { detail: kept.instanceName ?? null }));
      return kept;
    },
  });
}

function AdminInstance({ setting }: { setting: ReadSetting }) {
  const ids = useId();
  const root = useRef<HTMLElement>(null);
  const [unit, card] = useSaveUnit(INSTANCE_CARD.id, () => instanceUnit(setting));
  useUnitFocus(root, card.focus);
  useLiveValue(NAME.id, String(card.values.instanceName ?? ""));
  const error = tooLong(String(card.values.instanceName ?? ""), PERSON_NAME_LIMIT) ?? card.errors.instanceName;
  return <SettingsCard ref={root} id={INSTANCE_CARD.id} title={INSTANCE_CARD.title} headingId="instance-heading">
    <form className={cardFormClass} noValidate onSubmit={event => { event.preventDefault(); unit.save(); }}>
      <LabelledField id={NAME.id} label={NAME.label} inputId={`${ids}-name`} saved={card.saved.includes("instanceName")}
        error={error} errorId={`${ids}-name-error`}>
        <TextInput id={`${ids}-name`} data-unit-key="instanceName" value={String(card.values.instanceName ?? "")} accepted={String(card.kept.instanceName ?? "")}
          disabled={card.busy} {...fieldError(error, `${ids}-name-error`)}
          onChange={event => unit.edit("instanceName", event.target.value)} />
      </LabelledField>
      {card.note && <ErrorNote message={card.note.message} onRetry={card.note.retry ? () => unit.retry() : undefined} onDismiss={() => unit.dismiss()} />}
      {card.saveLine && <SaveLine busy={card.busy} onCancel={() => unit.cancel()} />}
    </form>
  </SettingsCard>;
}

function MemberInstance({ name }: { name: string | null }) {
  const ids = useId();
  return <SettingsCard id={INSTANCE_CARD.id} title={INSTANCE_CARD.title} headingId="instance-heading">
    <LabelledField id={NAME.id} label={NAME.label} inputId={`${ids}-name`}>
      <TextInput id={`${ids}-name`} value={name ?? ""} disabled readOnly />
    </LabelledField>
    <Note>Only admins can change the instance name.</Note>
  </SettingsCard>;
}
