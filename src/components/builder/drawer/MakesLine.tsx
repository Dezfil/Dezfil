import { makesWords } from "./makes-words";
import type { DryRunPreview } from "./use-dry-run";

/** What Run would make, in one sentence: in a tool's form and on a workflow's step. */
export function MakesLine({ made }: { made: DryRunPreview }) {
  return makesWords(made).map(({ text, strong }, at) => (strong ? <strong key={at}>{text}</strong> : text));
}
