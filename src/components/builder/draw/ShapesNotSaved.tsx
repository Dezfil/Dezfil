"use client";

import { useContext, useSyncExternalStore } from "react";
import { DocumentEditorContext } from "../../document-editor-context";
import { useUnsavedNavigation } from "../../use-unsaved-navigation";
import { Button } from "../../ui/Button";
import { StateCard, StateNews } from "../../ui/StateCard";
import type { DrawSessionApi } from "./use-draw-session";

const never = () => () => {}, none = () => null;

/** What the map says while drawn shapes stand on it that the server refused:
 * why, and that they can be sent again. A map that takes no more changes has a
 * card of its own, which speaks for them: nothing is sent before a reload. */
export function ShapesNotSaved({ session: { waiting, tryAgain, letGo } }: { session: DrawSessionApi }) {
  const sequence = useContext(DocumentEditorContext)?.sequence;
  const halt = useSyncExternalStore(sequence?.subscribe ?? never, sequence?.why ?? none, none);
  const standing = waiting.filter((shape) => shape.refused !== undefined);
  const refused = halt ? [] : standing;
  const trying = refused.some((shape) => shape.trying);
  const last = refused.at(-1), one = refused.length === 1;
  // Where no reload helps, that card lists them as lost, and asks itself.
  useUnsavedNavigation(standing.length > 0 && !sequence?.accessLost);
  const title = one ? "A drawn shape is not saved" : `${refused.length} drawn shapes are not saved`;
  const text = `${last?.refused} ${one ? "The shape is" : "The shapes are"} still on this map.`;
  return (
    <>
      <StateNews of={last ? `${refused.length} ${last.id}` : null} urgent words={`${title}. ${text}`} />
      {last && (
        <StateCard tone="red" data-map-error data-shapes-kept title={title} text={text}
          actions={<>
            <Button busy={trying} keepsFocus onClick={tryAgain}>Try again</Button>
            <Button variant="quiet" disabled={trying} onClick={letGo}>{one ? "Remove shape" : "Remove shapes"}</Button>
          </>} />
      )}
    </>
  );
}
