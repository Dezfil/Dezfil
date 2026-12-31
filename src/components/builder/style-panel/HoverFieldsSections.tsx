"use client";

import { useState } from "react";
import type { LayerField } from "@/lib/layer-service";
import type { Layer } from "@/lib/metadata/maps";
import { CollapsibleSection } from "../CollapsibleSection";
import { SwitchRow } from "../../ui/Switch";
import { namedFields, type OfferedField } from "./offered-fields";
import { fieldWords } from "./section-words";
import styles from "../StylePanel.module.css";

/**
 * The Tooltip and Pop-up field sections, out of `StylePanel.tsx`. Each
 * section is one Automatic switch — an immediate on/off state — over a
 * pick-many checkbox list of fields: the ruled split exactly. Automatic
 * means null; explicit lists keep the layer's field order, not click order.
 * The tooltip has a switch of its own over them: a layer whose list is empty
 * shows none, so off is that empty list, and on is what the layer had last,
 * as far as it still has those fields.
 */

const AUTO_FIELDS = 8;

function FieldsSection({
  layerId,
  name,
  label,
  stored,
  fields,
  offSwitch,
  onChange,
}: {
  layerId: string;
  name: string;
  label: string;
  /** Null = automatic. */
  stored: string[] | null;
  fields: OfferedField[];
  /** The name of the switch that takes the whole thing off, where it has one. */
  offSwitch?: string;
  onChange: (next: string[] | null) => void;
}) {
  const auto = stored === null;
  const off = offSwitch !== undefined && stored?.length === 0;
  // Read off the layer rather than off the clicks, so an undo counts too.
  const [last, setLast] = useState(off ? null : stored);
  if (!off && last !== stored) setLast(stored);
  const switchOn = () => {
    const there = last?.filter((name) => fields.some((f) => f.name === name)) ?? [];
    onChange(there.length === 0 ? null : there);
  };
  const toggle = (fieldName: string) => {
    if (stored === null) return;
    const current = new Set(stored);
    if (current.has(fieldName)) current.delete(fieldName);
    else current.add(fieldName);
    // Preserve the layer's field order, not click order.
    onChange(fields.map((f) => f.name).filter((n) => current.has(n)));
  };
  return (
    <CollapsibleSection layerId={layerId} name={name} label={label} owns={[name]} set={fieldWords(stored, fields)}>
      {offSwitch && (
        <SwitchRow
          className={styles.checkRow}
          checked={!off}
          disabled={fields.length === 0}
          onChange={(e) => (e.target.checked ? switchOn() : onChange([]))}
          label={offSwitch}
        />
      )}
      {!off && <SwitchRow
        className={styles.checkRow}
        checked={auto}
        disabled={fields.length === 0}
        onChange={(e) =>
          onChange(
            e.target.checked
              ? null
              : fields.slice(0, AUTO_FIELDS).map((f) => f.name),
          )
        }
        label="Automatic (first fields)"
      />}
      {!auto && !off && (
        <div className={styles.fieldChecks}>
          {fields.map((f) => (
            <label key={f.name} className={styles.checkRow}>
              <input
                type="checkbox"
                checked={stored?.includes(f.name) ?? false}
                onChange={() => toggle(f.name)}
              />
              {f.words}
            </label>
          ))}
        </div>
      )}
    </CollapsibleSection>
  );
}

export function HoverFieldsSections({
  layer,
  fields,
  onTooltip,
  onPopup,
}: {
  layer: Layer;
  fields: LayerField[];
  onTooltip: (tooltip: string[] | null) => void;
  onPopup: (popup: string[] | null) => void;
}) {
  return (
    <>
      {/* Tooltip fields — heatmaps aren't hoverable; the host renders
          us only when hoverable. */}
      <FieldsSection
        layerId={layer.id}
        key={`${layer.id} tooltip`}
        name="tooltip"
        label="Tooltip"
        offSwitch="Show tooltip"
        stored={layer.tooltip}
        fields={namedFields(fields, layer.viz, layer.tooltip)}
        onChange={onTooltip}
      />
      {/* Pop-up fields — the click card, chosen independently of the
          tooltip. */}
      <FieldsSection
        layerId={layer.id}
        name="popup"
        label="Pop-up"
        stored={layer.popup}
        fields={namedFields(fields, layer.viz, layer.popup)}
        onChange={onPopup}
      />
    </>
  );
}
