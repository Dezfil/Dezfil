"use client";

import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { IconFolderMinus } from "../gallery-icons";
import { ErrorNote } from "../ui/ErrorNote";
import { focusForNow } from "../ui/focus-for-now";
import { ProjectNotice } from "./ProjectNotice";
import { putBack } from "./take-out";
import { putBackWords, takenOutWords, takeOutLabel, type PlaceChange, type TakeOutPlace, type TakeOutSubject } from "./take-out-model";
import { TakeOutDialog } from "./TakeOutDialog";

/** What a page tells last about a project, and by what something taken out is
 * put back. */
interface Told {
  text: string;
  undo: { subject: TakeOutSubject; projectId: string; projectName: string; receipt: string } | null;
  /** The page has read its list again since, so what it holds now is news. */
  reread: boolean;
}

/**
 * Taking something out of a project, as every page offers it: the question,
 * the note afterwards and its Undo. The page keeps its own list, and tells in
 * the same place what it put into a project: only the last of the two holds.
 *
 * Undo is offered while the server gave a receipt for it, and until the page,
 * read again, shows the thing in a project. The server has the last word on
 * both.
 */
export function useTakeOut({ landing, whereNow, onMoved }: {
  /** Where the focus goes on to once what held it is gone. */
  landing: RefObject<HTMLElement | null>;
  /** The projects a thing is in as this page has it now; undefined where the
   * page does not hold it. */
  whereNow: (subject: TakeOutSubject) => readonly string[] | undefined;
  /** It left this project, or came back to it: the page changes what it holds
   * and reads it again, and answers whether that worked. Null where the page
   * only reads again: what it holds is not there as it shows it. */
  onMoved: (subject: TakeOutSubject, change: PlaceChange | null) => Promise<boolean>;
}): {
  ask: (subject: TakeOutSubject, places: readonly TakeOutPlace[]) => void;
  /** What else the page did with a project: it takes the note's place. */
  tell: (text: string) => void;
  question: ReactNode;
  note: ReactNode;
} {
  const [asking, setAsking] = useState<{ subject: TakeOutSubject; places: readonly TakeOutPlace[] } | null>(null);
  const [told, setTold] = useState<Told | null>(null);
  const [refusal, setRefusal] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  // The button that asked leaves with its card, and Undo with its press. The
  // focus goes on to Undo where there is one, once the question is closed.
  const undoButton = useRef<HTMLButtonElement>(null), focusNext = useRef(false);
  useEffect(() => {
    if (!focusNext.current || asking) return;
    focusNext.current = false;
    if (undoButton.current) undoButton.current.focus();
    else if (landing.current) focusForNow(landing.current);
  }, [asking, told, refusal, landing]);

  const receipt = told?.undo ?? null, where = receipt && whereNow(receipt.subject);
  const moved = !!receipt && !!told?.reread && !!where && (receipt.subject.kind === "dataset" ? where.includes(receipt.projectId) : where.length > 0);
  const undo = moved ? null : receipt;

  const bringBack = async () => {
    if (!told || !undo || inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setRefusal(null);
    const refused = await putBack(undo.projectId, undo.receipt);
    inFlight.current = false;
    focusNext.current = true;
    setBusy(false);
    if (refused === null) {
      setTold({ ...told, text: putBackWords(undo.subject.name, undo.projectName), undo: null });
      void onMoved(undo.subject, { back: undo.projectId });
      return;
    }
    setRefusal(refused.refusal);
    if (!refused.over) return;
    setTold(null);
    // Where it is by now is not what the page shows.
    void onMoved(undo.subject, null);
  };

  return {
    ask: (subject, places) => setAsking({ subject, places }),
    tell: (text) => {
      setRefusal(null);
      setTold({ text, undo: null, reread: false });
    },
    question: asking && (
      <TakeOutDialog
        subject={asking.subject}
        places={asking.places}
        onClose={(gone) => {
          setAsking(null);
          if (!gone) return;
          focusNext.current = true;
          setTold((now) => (now?.undo ? now : null));
          void onMoved(asking.subject, null);
        }}
        onDone={(place, receipt) => {
          const { subject } = asking;
          focusNext.current = true;
          setAsking(null);
          setRefusal(null);
          const note: Told = {
            text: takenOutWords(subject.name, place),
            undo: receipt && place.name !== null ? { subject, projectId: place.id, projectName: place.name, receipt } : null,
            reread: false,
          };
          setTold(note);
          void onMoved(subject, { left: place.id }).then((read) => {
            if (read) setTold((now) => (now === note ? { ...now, reread: true } : now));
          });
        }}
      />
    ),
    note: (
      <>
        {refusal && <ErrorNote message={refusal} onDismiss={() => setRefusal(null)} />}
        {told && (
          <ProjectNotice
            note={{ text: told.text }}
            act={undo ? { label: "Undo", busy, onClick: () => void bringBack() } : undefined}
            actRef={undoButton}
            landing={landing}
            onDismiss={() => setTold(null)}
          />
        )}
      </>
    ),
  };
}

/** The button of a card or a row; nothing where this person may not take the
 * thing out of any project. */
export function TakeOutButton({ name, places, onAsk }: { name: string; places: readonly TakeOutPlace[]; onAsk: () => void }) {
  if (places.length === 0) return null;
  const label = takeOutLabel(places);
  return (
    <button
      type="button"
      data-hint={label}
      aria-label={`${label}: ${name}`}
      onClick={(e) => {
        e.stopPropagation();
        onAsk();
      }}
    >
      <IconFolderMinus />
    </button>
  );
}
