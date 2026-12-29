import { ErrorNote } from "../../ui/ErrorNote";
import { runEndWords, type RunEnd } from "./run-end";

/** What went wrong with a run: the sentence, and the server's words behind
 * it. Amber while it is only not known. */
export function RunEndNote({ end, tool, kept = false, ...rest }: {
  end: RunEnd;
  tool: string;
  /** Whether the form that asked is still there with its settings. */
  kept?: boolean;
} & Record<`data-${string}`, string | boolean | undefined>) {
  const { text, table, after, detail } = runEndWords(end, tool, kept);
  return (
    <ErrorNote
      {...rest}
      data-run-end={end.kind}
      tone={end.kind === "unknown" ? "warn" : "danger"}
      message={<>{text}{table === null ? null : <em>{table}</em>}{after}</>}
      detail={detail}
    />
  );
}
