"use client";

import { useCallback, useId, useMemo, useRef, useState } from "react";
import type { RemovalPreview } from "@/lib/project-removal";
import table from "../DeleteTableDialog.module.css";
import { IconMap, IconWorkflow } from "../gallery-icons";
import { PublishedChip } from "../PublishChip";
import { useAsync } from "../ui/AsyncState";
import { Button } from "../ui/Button";
import { Dialog } from "../ui/Dialog";
import { ErrorNote } from "../ui/ErrorNote";
import { Select } from "../ui/Field";
import { readRemoval, takeOut } from "./take-out";
import { nameWithMark, useToldApart } from "./told-apart";
import { goneWords, incompleteWords, placeName, placeOptions, takeOutLines, type TakeOutPlace, type TakeOutSubject } from "./take-out-model";
import home from "./ProjectHome.module.css";
import styles from "./TakeOutDialog.module.css";

/**
 * The question before a map, a workflow or a dataset is taken out of a
 * project: what ends, what stays, and for a dataset what uses it, as far as
 * this person can open it. A thing that is in several projects says which one
 * first, and goes out of that one alone.
 *
 * Take it out waits for what the server says of it. A refusal keeps the
 * question and says why, and the server is asked again for a press that
 * follows. Where it is not there any more, the only way is back to the page,
 * which reads its list again.
 */
export function TakeOutDialog({ subject, places: given, onClose, onDone }: {
  subject: TakeOutSubject;
  /** Where it can be taken out, one or more. */
  places: readonly TakeOutPlace[];
  onClose: (gone: boolean) => void;
  onDone: (place: TakeOutPlace, receipt: string | null) => void;
}) {
  const said = useId();
  // Two projects of one name are told apart in the question and after it.
  const apart = useToldApart(useMemo(() => [...new Map(given.flatMap((place) => place.namesakes ?? []).map((one) => [one.id, one])).values()], [given]));
  const places = useMemo(() => given.map((place) => (place.name === null ? place : { ...place, name: nameWithMark(place.name, apart.get(place.id)) })), [given, apart]);
  const [picked, setPicked] = useState(0);
  const place = places[picked];
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inFlight = useRef(false);
  const { state, retry } = useAsync<RemovalPreview>(
    useCallback(() => readRemoval(subject, place.id), [subject, place.id]),
    `${subject.kind}|${subject.id}|${place.id}`,
  );
  const preview = state.status === "ready" ? state.value : null;
  const gone = state.status === "failed" && state.error === goneWords(subject.kind);
  const close = () => { if (!inFlight.current) onClose(gone); };

  const confirm = async () => {
    if (inFlight.current || !preview) return;
    inFlight.current = true;
    setBusy(true);
    setError(null);
    const outcome = await takeOut(subject, place, preview);
    if (outcome.out) return onDone(place, outcome.receipt);
    setError(outcome.refusal);
    inFlight.current = false;
    setBusy(false);
    retry();
  };

  return (
    <Dialog
      label={`Take ${subject.name} out of a project`}
      describedBy={said}
      className={home.dialog}
      data-take-out={subject.id}
      onClose={close}
    >
      <div className={home.dialogHead}>
        <strong>Take {subject.name} out of {places.length > 1 ? "a project" : placeName(place)}?</strong>
      </div>
      <div className={table.body}>
        {places.length > 1 && (
          <Select className={styles.pick} value={picked} disabled={busy} aria-label="Project"
            onChange={(e) => { setPicked(Number(e.target.value)); setError(null); }}>
            {placeOptions(places).map((words, i) => <option key={places[i].id} value={i}>{words}</option>)}
          </Select>
        )}
        {gone ? <div id={said}><ErrorNote message={state.error} /></div> : <p id={said}>{takeOutLines(subject, preview).join(" ")}</p>}
        {subject.kind === "dataset" && state.status !== "failed" && (preview === null
          ? <p role="status">Checking what uses it…</p>
          : <Uses readers={preview.readers} complete={preview.complete} />)}
        {error && !gone && <ErrorNote message={error} />}
        {!error && !gone && state.status === "failed" && <ErrorNote message={state.error} onRetry={retry} />}
      </div>
      <div className={home.dialogFoot}>
        {gone ? <Button onClick={close}>Close</Button> : <>
          <Button variant="quiet" onClick={close} disabled={busy}>Cancel</Button>
          <Button variant="danger" onClick={() => void confirm()} busy={busy} disabled={preview === null}>Take it out</Button>
        </>}
      </div>
    </Dialog>
  );
}

/** The maps and workflows that use the dataset, as far as this person can open
 * them. An empty list says nothing: it would pass for a promise. */
function Uses({ readers, complete }: Pick<RemovalPreview, "readers" | "complete">) {
  const listed = useId();
  return (
    <>
      {readers.length > 0 && (
        <>
          <p id={listed}>Maps and workflows you can open that use it:</p>
          <ul className={table.readers} aria-labelledby={listed} data-uses>
            {readers.map((reader) => (
              <li key={`${reader.kind} ${reader.id}`} className={table.reader}>
                <span className={table.icon} aria-hidden="true">{reader.kind === "map" ? <IconMap /> : <IconWorkflow />}</span>
                <span className={table.text}>
                  <span className={table.name} title={reader.name}>{reader.name}</span>
                  <span className={table.what}>{reader.kind === "map" ? "Map" : "Workflow"}</span>
                </span>
                {reader.published && <PublishedChip />}
              </li>
            ))}
          </ul>
        </>
      )}
      {!complete && <ErrorNote tone="warn" message={incompleteWords(readers.length)} />}
    </>
  );
}
