import { splitEngineWords } from "@/lib/query/engine-words";
import { TechnicalDetail } from "./ErrorNote";

/** A failure message in a line of a list, where no note stands: the app's
 * sentence, and the engine's own words, when it carries any, for whoever
 * opens them, as the engine wrote them. */
export function EngineWords({ text }: { text: string }) {
  const { lead, engine } = splitEngineWords(text);
  return (
    <>
      {lead}
      {engine === null ? null : <TechnicalDetail detail={engine} />}
    </>
  );
}
