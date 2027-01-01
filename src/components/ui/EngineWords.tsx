import { splitEngineWords } from "@/lib/query/engine-words";
import { overDetail, saidOf } from "@/lib/query/plain-engine";
import { TechnicalDetail } from "./ErrorNote";

/** A failure message where no note stands, in a line of a list, a panel or a
 * question: the app's sentence, made here where the message is the engine's
 * alone, and the engine's own words, when it carries any, for whoever opens
 * them, as the engine wrote them. */
export function EngineWords({ text }: { text: string }) {
  const { lead, engine } = splitEngineWords(text);
  if (engine === null) return text;
  return (
    <>
      {lead.trim() ? lead : overDetail(saidOf(text).message)}
      <TechnicalDetail detail={engine} />
    </>
  );
}
