"use client";

import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { Button } from "../ui/Button";
import { CopyIcon } from "../ui/icons";
import { StateCard, StateList, StateNews, StateRow } from "../ui/StateCard";
import { leaveWithout } from "../auth/departure";
import { useUnsavedNavigation } from "../use-unsaved-navigation";
import { saverWords, type DocumentNoun, type Saver } from "./saver";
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
 * The page can save nothing more: somebody saved a newer version, or the
 * person may no longer edit. It says who and what is not saved, and before a
 * reload drops that, it asks with the changes one by one.
 */
export function StaleDocumentCard({ noun, stale, ended, saver, changes, told: refused, onAsk, onReload }: {
  noun: DocumentNoun;
  stale: boolean;
  /** The person may no longer edit: no version to wait for. */
  ended: boolean;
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
  // What was refused changed nothing where the list is empty: nothing to lose.
  const nothing = changes.length === 0;
  useUnsavedNavigation(stale && !leaving && !nothing);
  // Ended access is not recovered in place: the page reloads, and the server
  // decides what the person may now see. The guard above lets go first (an
  // effect's cleanup runs before any effect starts), so the browser does not
  // ask a second time.
  useEffect(() => {
    if (!leaving) return;
    leaveWithout("asked");
    window.location.reload();
  }, [leaving]);

  // The question takes the focus, and gives it back to the button that asked.
  const card = useRef<HTMLDivElement>(null), door = useRef<HTMLButtonElement>(null);
  const before = useRef(step);
  useEffect(() => {
    if (before.current === step) return;
    before.current = step;
    (step === "told" ? door.current : card.current)?.focus();
  }, [step]);

  const { title, version } = saverWords(saver ?? { kind: "unknown" }, noun);
  const reload = async () => {
    if (busy) return;
    setBusy(true);
    if (ended) { setLeaving(true); return; }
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

  const told = ended ? `You can no longer edit this ${noun}` : title;
  const news = step === "failed" ? `failed ${failures}` : ended ? "ended" : saver === undefined ? null : "stale";
  const failedTitle = "Couldn’t reload", failedText = `Check your connection, then try again.${nothing ? "" : " Your changes are still here."}`;
  return (
    <>
      <StateNews of={news} urgent={step === "failed"} words={step === "failed" ? `${failedTitle}. ${failedText}` : `${told}. ${refused}`} />
      {step === "failed" ? (
        <StateCard ref={card} tabIndex={-1} onKeyDown={onKeyDown} tone="red" data-stale-recovery="failed" title={failedTitle} text={failedText}
          actions={<>
            <Button onClick={() => void reload()} busy={busy} keepsFocus>Try again</Button>
            <Button variant="quiet" onClick={back} disabled={busy}>Not now</Button>
          </>} />
      ) : step === "asked" && !nothing ? (
        <StateCard ref={card} tabIndex={-1} onKeyDown={onKeyDown} tone="amber" data-stale-recovery="asked" title="Reload and drop your changes?"
          text={`${ended ? "Copy what you want to keep." : version} You lose:`}
          actions={<>
            <Button variant="danger" onClick={() => void reload()} busy={busy} keepsFocus>Drop my changes and reload</Button>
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
        <StateCard tone="amber" data-stale-recovery="told" title={told} text={refused}
          actions={<Button ref={door} busy={busy} keepsFocus onClick={() => {
            if (nothing) { void reload(); return; }
            onAsk();
            setStep("asked");
          }}>{nothing ? "Reload" : "Reload…"}</Button>} />
      )}
    </>
  );
}
