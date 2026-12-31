import type { DataTable } from "./api";
import type { NoticeTone } from "./use-transient-notice";

/**
 * Skipped container members: the import answer names every member the
 * format's reader enumerated but did not import, with its reason, and
 * every one that was imported with something missing. The notice pairs
 * each member with that reason — visibility only; the answer itself is
 * unchanged.
 */

export interface SkippedMember {
  layer: string;
  reason: string;
  /** Its table was made, and lacks what the reason says. */
  imported?: boolean;
}

/** What a file's only table lacks: the import's answer carries it beside the
 * table, and is that table everywhere else. */
export const lackOf = (table: DataTable & { skipped?: SkippedMember[] }): string | null =>
  table.skipped?.find((s) => s.imported)?.reason ?? null;

/** A skip with the file it came from: a batch's skips
 * from several files must stay simultaneously attributable. */
export interface AttributedSkip extends SkippedMember {
  source: string;
}

export function skippedNotice(skipped: SkippedMember[]): string {
  const said = (members: SkippedMember[]) => members.map((s) => `${s.layer} (${s.reason})`).join(", ");
  const out = skipped.filter((s) => !s.imported), short = skipped.filter((s) => s.imported);
  return [
    ...(out.length ? [`Skipped ${out.length} member${out.length === 1 ? "" : "s"}: ${said(out)}`] : []),
    ...(short.length ? [`Imported with something missing: ${said(short)}`] : []),
  ].join(". ");
}

/** An import that left something out is a warning, though it went through:
 * its notice stays until the person has read what is not there. */
export const skipTone = (skipped: SkippedMember[] | null): NoticeTone => (skipped?.length ? "warn" : "ok");

/** Each member named under its source file, and the file itself by its name. */
export const underSource = ({ source, layer, ...rest }: AttributedSkip): SkippedMember => ({ ...rest, layer: layer === source ? source : `${source}: ${layer}` });

/** The batch form: each member named under its source file,
 * so two files' skips never blur together. */
export function attributedSkippedNotice(skipped: AttributedSkip[]): string {
  return skippedNotice(skipped.map(underSource));
}

/** The builder's whisper is last-wins, so each created table's notice
 * carries the import's skips with it instead of erasing them. The two
 * read as two sentences: a notice that already ends one gets no second
 * stop, and an empty one leaves the skips alone. */
export function withSkips(
  text: string,
  skipped: SkippedMember[] | null,
): string {
  if (!skipped?.length) return text;
  if (text === "") return skippedNotice(skipped);
  return `${text}${/[.!?]$/.test(text) ? "" : "."} ${skippedNotice(skipped)}`;
}
