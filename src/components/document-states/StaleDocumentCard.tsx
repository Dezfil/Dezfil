"use client";

import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { Button } from "../ui/Button";
import { CopyIcon } from "../ui/icons";
import { StateCard, StateList, StateNews, StateRow } from "../ui/StateCard";
import { leaveWithout } from "../auth/departure";
import { useUnsavedNavigation } from "../use-unsaved-navigation";
import type { Halt } from "./halt";
import { haltWords, wayWords } from "./halt-words";
import { WAYS_BACK } from "./no-longer-available";
import type { DocumentNoun, Saver } from "./saver";
import { useCopied } from "./use-copied";

/** One thing on the page that the server does not have, as the question
 * before a reload lists it. */
export interface DroppedChange {
  id: string;
  name: string;
  /** What happened to it, a sentence each. */
  facts: string[];
  /** The text a person typed into it, which nothing else holds. */
  copy?: string;
  /** What its button says; "Copy text" without it. */
  copyLabel?: string;
}

function CopyText({ text, label = "Copy text" }: { text: string; label?: string }) {
  const { words, copy } = useCopied(label);
  return <Button onClick={() => void copy(text)} data-copy-text><CopyIcon /> {words}</Button>;
}

/**
 * The page can save nothing more: somebody saved a newer version, a part of
 * the document or all of it is not there any more, or the person may no
 * longer edit. It says that and what is not saved, and before the way on
 * drops the changes, it asks with them one by one.
 */
export function StaleDocumentCard({ noun, halt, saver, changes, told: refused, onAsk, onReload }: {
  noun: DocumentNoun;
  halt: Halt;
  /** Undefined while the server is being asked. */
  saver: Saver | undefined;
  changes: readonly DroppedChange[];
  /** What is not saved, in the card's sentence. */
  told: string;
  /** The person means to reload: somebody may have saved since the refusal. */
  onAsk: () => void;
  /** Reads the newest version and puts it in place of this one. */
  onReload: () => Promise<unknown> | undefined;
}) {
  const [step, setStep] = useState<"told" | "asked" | "failed">("told");
  const [busy, setBusy] = useState(false);
  const [failures, setFailures] = useState(0);
  const [leaving, setLeaving] = useState(false);
  const { title, version, way } = haltWords(halt, saver, noun);
  const { go, question, drop } = wayWords(way, noun);
  // What was refused changed nothing where the list is empty: nothing to lose.
  const nothing = changes.length === 0;
  useUnsavedNavigation(!leaving && !nothing);
  // Ended access is not recovered in place: the page reloads, and the server
  // decides what the person may now see. A document that is gone is left for
  // the list it stood in. The guard above lets go first (an effect's cleanup
  // runs before any effect starts), so the browser does not ask a second time.
  useEffect(() => {
    if (!leaving) return;
    leaveWithout("asked");
    if (way === "back") window.location.assign(WAYS_BACK[noun].href);
    else window.location.reload();
  }, [leaving, noun, way]);

  // The question takes the focus, and gives it back to the button that asked.
  const card = useRef<HTMLDivElement>(null), door = useRef<HTMLButtonElement>(null);
  const before = useRef(step);
  useEffect(() => {
    if (before.current === step) return;
    before.current = step;
    (step === "told" ? door.current : card.current)?.focus();
  }, [step]);

  const reload = async () => {
    if (busy) return;
    setBusy(true);
    if (way !== "here") { setLeaving(true); return; }
    // Where the card still stands after it, it has something else to say: the
    // person may no longer edit.
    try { await onReload(); setStep("told"); }
    catch { setFailures((n) => n + 1); setStep("failed"); }
    finally { setBusy(false); }
  };
  const back = () => { if (!busy) setStep("told"); };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== "Escape" || step === "told") return;
    // Escape belongs to the question, not to what is selected behind it.
    event.preventDefault();
    event.stopPropagation();
    back();
  };

  const unknown = saver === undefined && (halt.kind === "changed" || halt.kind === "missing");
  const news = step === "failed" ? `failed ${failures}` : unknown ? null : halt.kind;
  const failedTitle = "Couldn’t reload", failedText = `Check your connection, then try again.${nothing ? "" : " Your changes are still here."}`;
  return (
    <>
      <StateNews of={news} urgent={step === "failed"} words={step === "failed" ? `${failedTitle}. ${failedText}` : `${title}. ${refused}`} />
      {step === "failed" ? (
        <StateCard ref={card} tabIndex={-1} onKeyDown={onKeyDown} tone="red" data-stale-recovery="failed" title={failedTitle} text={failedText}
          actions={<>
            <Button onClick={() => void reload()} busy={busy} keepsFocus>Try again</Button>
            <Button variant="quiet" onClick={back} disabled={busy}>Not now</Button>
          </>} />
      ) : step === "asked" && !nothing ? (
        <StateCard ref={card} tabIndex={-1} onKeyDown={onKeyDown} tone="amber" data-stale-recovery="asked" title={question}
          text={`${version} You lose:`}
          actions={<>
            <Button variant="danger" onClick={() => void reload()} busy={busy} keepsFocus>{drop}</Button>
            <Button variant="quiet" onClick={back} disabled={busy}>Not now</Button>
          </>}>
          <StateList label="What you lose">
            {changes.map((change) => (
              <StateRow key={change.id} name={change.name} text={change.facts.join(" ")}
                action={change.copy ? <CopyText text={change.copy} label={change.copyLabel} /> : undefined} />
            ))}
          </StateList>
        </StateCard>
      ) : (
        <StateCard tone="amber" data-stale-recovery="told" title={title} text={refused}
          actions={<Button ref={door} busy={busy} keepsFocus onClick={() => {
            if (nothing) { void reload(); return; }
            onAsk();
            setStep("asked");
          }}>{nothing ? go : `${go}…`}</Button>} />
      )}
    </>
  );
}
