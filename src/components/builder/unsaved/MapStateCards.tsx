"use client";

import { useSyncExternalStore } from "react";
import { StaleDocumentCard } from "../../document-states/StaleDocumentCard";
import { Button } from "../../ui/Button";
import { StateCard, StateNews } from "../../ui/StateCard";
import { BuilderGone, readBuilderRecovery, type BuilderRecoveryProps } from "../BuilderRecovery";
import type { useBuilderMutations } from "../use-builder-mutations";
import type { FailureKey } from "../use-mutation-lane";
import { refusedWords } from "./map-changes";
import { saysOverMap } from "./says-over-map";
import type { MapStates } from "./use-map-states";

/**
 * What the map says over itself while something on it is not saved: that
 * somebody was faster, first, and under it each save that failed, on its own
 * card. Putting one away leaves the others.
 */
export function MapStateCards({ mapId, mutations, states, onRecovered }: {
  mapId: string;
  mutations: ReturnType<typeof useBuilderMutations>;
  states: Pick<MapStates, "unsaved" | "askLater">;
} & Pick<BuilderRecoveryProps, "onRecovered">) {
  const { stale, sequence, failures, failureTitles, clearFailure } = mutations;
  const { unsaved, askLater } = states;
  // A map can go out of reach after it was refused, by the reload itself.
  const ended = useSyncExternalStore(sequence.subscribe, sequence.lost, sequence.lost);
  const reload = async () => {
    try {
      const seed = await readBuilderRecovery(mapId);
      sequence.dispose();
      onRecovered?.(seed);
    } catch (cause) {
      // The map is out of reach by now: that is no matter of the connection,
      // and the card goes on to say what it is.
      if (!(cause instanceof BuilderGone)) throw cause;
      sequence.halt(true);
    }
  };
  // The newest first, which is also the one said aloud.
  const failed = (Object.keys(failures) as FailureKey[]).filter(saysOverMap)
    .map((lane) => ({ lane, nth: failureTitles[lane]?.nth ?? 0, title: failureTitles[lane]?.title || "Couldn’t save your last change", text: failures[lane]! }))
    .sort((a, b) => b.nth - a.nth);
  return (
    <>
      {stale && (
        <StaleDocumentCard noun="map" stale={stale} ended={ended} saver={unsaved.saver} changes={unsaved.changes}
          told={refusedWords(unsaved.changes)} onAsk={askLater} onReload={reload} />
      )}
      <StateNews of={failed.length ? `${failed[0].nth}` : null} urgent words={failed.length ? `${failed[0].title}. ${failed[0].text}` : ""} />
      {failed.map(({ lane, title, text }) => (
        <StateCard key={lane} tone="red" data-map-error data-lane={lane} title={title} text={text}
          actions={<Button onClick={() => clearFailure(lane)}>Dismiss</Button>} />
      ))}
    </>
  );
}
