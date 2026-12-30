import { columnTypeWords } from "@/lib/column-type-words";

/**
 * How a column of numbers is shown in a result: plain digits, one below the
 * other, so that they compare. Whole numbers are whole. The others have the
 * same number of decimals all the way down, as many as the longest needs and
 * six at most; a click on the cell still gives the value in full. Pure.
 */
export interface ShownNumber {
  text: string;
  /** Digits were left out. */
  cut: boolean;
}

const MOST = 6;
/** From here on a JavaScript number prints no plain digits. */
const HUGE = 1e21;

/** What the database sends as text: numbers with more digits than JavaScript
 * keeps. */
const DIGITS = /^(-?)(\d+)(?:\.(\d+))?$/;

const trimmed = (decimals: string) => decimals.replace(/0+$/, "").length;

/** A decimal written as text, rounded half away from zero. */
function rounded([, sign, whole, decimals = ""]: RegExpExecArray, places: number): string {
  const kept = BigInt(whole + decimals.slice(0, places).padEnd(places, "0")) + (Number(decimals[places] ?? 0) >= 5 ? 1n : 0n);
  const digits = kept.toString().padStart(places + 1, "0");
  const text = places ? `${digits.slice(0, -places)}.${digits.slice(-places)}` : digits;
  return kept === 0n ? text : sign + text;
}

/** A number that plain digits would show as 0, or could not show. */
function short(value: number): string {
  return Number(value.toPrecision(MOST + 1)).toExponential();
}

/** The way to show this column's cells, or null for a column that holds no
 * numbers. `null`, "NaN" and "Infinity" are the caller's to show. */
export function numberColumn(type: string, values: readonly unknown[]): ((value: number | string) => ShownNumber) | null {
  const kind = columnTypeWords(type);
  if (kind === "Whole number") return (value) => ({ text: typeof value === "number" && Math.abs(value) < HUGE ? value.toFixed(0) : String(value), cut: false });
  if (kind !== "Decimal") return null;
  const needs = (value: unknown): number => {
    if (typeof value === "number") return Number.isFinite(value) && Math.abs(value) < HUGE ? trimmed(value.toFixed(MOST).split(".")[1]) : 0;
    const parts = typeof value === "string" ? DIGITS.exec(value) : null;
    return parts ? trimmed(rounded(parts, MOST).split(".")[1]) : 0;
  };
  const places = values.reduce<number>((most, value) => Math.max(most, needs(value)), 0);
  return (value) => {
    if (typeof value === "number") {
      if (value !== 0 && (Math.abs(value) >= HUGE || Number(value.toFixed(MOST)) === 0)) return { text: short(value), cut: Number(short(value)) !== value };
      const text = value.toFixed(places);
      return { text, cut: Number(text) !== value };
    }
    const parts = DIGITS.exec(value);
    if (!parts) return { text: value, cut: false };
    const text = rounded(parts, places);
    if (/^-?0(?:\.0*)?$/.test(text) && /[1-9]/.test(value)) return { text: short(Number(value)), cut: true };
    return { text, cut: trimmed(parts[3] ?? "") > places };
  };
}
