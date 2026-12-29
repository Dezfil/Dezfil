"use client";

import { SIZE_STEPS, type SizeStep } from "@/lib/export/image-definition";
import { ChoiceGroup } from "../../ui/ChoiceGroup";
import styles from "./ExportImageCard.module.css";

const STEPS = SIZE_STEPS.map((step) => ({ value: step, label: step.toUpperCase() }));

/**
 * XS, S, M and L for one part of the image, with what they size before them.
 * The row carries that name itself, so the words before it are for the eye
 * alone, and a screen reader hears them once.
 */
export function SizeRow({ name, heard = name, value, onChange, disabled, unavailable = {} }: {
  name: string;
  /** The row's name where the words before it need the heading they stand
   * under. It holds those words, for whoever speaks what they see. */
  heard?: string;
  value: SizeStep;
  onChange: (size: SizeStep) => void;
  disabled?: boolean;
  /** Why a step cannot be picked now; one that is absent can. */
  unavailable?: Partial<Record<SizeStep, string>>;
}) {
  return (
    <>
      <p className={styles.sizeName} aria-hidden>{name}</p>
      <ChoiceGroup
        label={heard}
        value={value}
        onChange={onChange}
        disabled={disabled}
        className={styles.seg}
        itemClassName={styles.segItem}
        choices={STEPS.map((step) => ({ ...step, disabled: Boolean(unavailable[step.value]), title: unavailable[step.value] }))}
      />
    </>
  );
}
