"use client";

import { useSyncExternalStore } from "react";
import { StaleDocumentCard } from "../../document-states/StaleDocumentCard";
import { Button } from "../../ui/Button";
import { StateCard, StateNews } from "../../ui/StateCard";
import { BuilderGone, readBuilderRecovery, type BuilderRecoveryProps } from "../BuilderRecovery";
import { useUnsavedNavigation } from "../../use-unsaved-navigation";
import type { useBuilderMutations } from "../use-builder-mutations";
import type { FailureKey } from "../use-mutation-lane";
import { nothing } from "../history-words";
import { refusedWords, stillHere } from "./map-changes";
import { whyRefused } from "./refused-save";
import { saysOverMap } from "./says-over-map";
import type { MapStates } from "./use-map-states";
import { giveUpQuery } from "../add-layer/query-draft";
import { giveUpWidgets } from "../widget-editor/typed-in-tab";

/**
 * What the map says over itself while something on it is not saved: that
 * somebody was faster, or, while the map can still be saved, what a refused
 * save left here, one card for the map and one for each layer; and under it
 * each act on a layer that failed. Putting one away leaves the others.
 */
export function MapStateCards({ mapId, mutations, states, onRecovered }: {
  mapId: string;
  mutations: ReturnType<typeof useBuilderMutations>;
  states: Pick<MapStates, "unsaved" | "askLater">;
} & Pick<BuilderRecoveryProps, "onRecovered">) {
  const { stale, sequence, drafts, kept, dismissKept, failures, failureTitles, clearFailure } = mutations;
  const { unsaved, askLater } = states;
  // Why it halted is learned after it did, and by the reload itself.
  const halt = useSyncExternalStore(sequence.subscribe, sequence.why, sequence.why);
  // Runs are a workflow's.
  const step = sequence.haltedStep === "run" ? null : sequence.haltedStep;
  const reload = async () => {
    try {
      const seed = await readBuilderRecovery(mapId);
      sequence.dispose();
      // Named as lost in the question before, and the next editor finds none.
      giveUpWidgets(mapId);
      for (const { id, layerId, copy } of unsaved.changes) if (layerId && copy && id === `${layerId}:sql`) giveUpQuery(mapId, layerId, copy);
      onRecovered?.(seed);
    } catch (cause) {
      // The map is out of reach by now: that is no matter of the connection,
      // and the card goes on to say what it is.
      if (!(cause instanceof BuilderGone)) throw cause;
      sequence.halt({ kind: "gone" });
    }
  };
  // Once somebody else was faster nothing more can be sent, and the first
  // card names these changes with the others.
  const refused = stale ? [] : (kept?.lanes ?? []).map(({ lane, layerId, count, reason, nth, trying }) => ({
    lane, nth, trying, title: `Couldn’t save your last change${count > 1 ? "s" : ""}`,
    text: `${whyRefused(reason)} ${stillHere(unsaved.changes.filter((change) => change.layerId === layerId))}`,
  })).sort((a, b) => b.nth - a.nth);
  useUnsavedNavigation(refused.length > 0);
  const failed = (Object.keys(failures) as FailureKey[]).filter(saysOverMap)
    .map((lane) => ({ lane, nth: failureTitles[lane]?.nth ?? 0, title: failureTitles[lane]?.title ?? "", text: failures[lane]! }))
    .sort((a, b) => b.nth - a.nth);
  return (
    <>
      {stale && halt && (
        <StaleDocumentCard noun="map" halt={halt} saver={unsaved.saver} changes={unsaved.changes}
          told={step && unsaved.changes.length + unsaved.shapes === 0 ? `${nothing(step)}.` : refusedWords(unsaved.changes, unsaved.shapes)} onAsk={askLater} onReload={reload} />
      )}
      <StateNews of={refused.length ? `${refused[0].nth}` : null} urgent words={refused.length ? `${refused[0].title}. ${refused[0].text}` : ""} />
      <StateNews of={failed.length ? `${failed[0].nth}` : null} urgent words={failed.length ? `${failed[0].title}. ${failed[0].text}` : ""} />
      {refused.map(({ lane, trying, title, text }) => (
        <StateCard key={lane} tone="red" data-map-error data-kept data-lane={lane} title={title} text={text}
          actions={<>
            <Button busy={trying} keepsFocus onClick={() => void drafts.again(lane)}>Try again</Button>
            <Button variant="quiet" disabled={trying} onClick={() => dismissKept(lane)}>Dismiss</Button>
          </>} />
      ))}
      {failed.map(({ lane, title, text }) => (
        <StateCard key={`act ${lane}`} tone="red" data-map-error data-lane={lane} title={title} text={text}
          actions={<Button onClick={() => clearFailure(lane)}>Dismiss</Button>} />
      ))}
    </>
  );
}
