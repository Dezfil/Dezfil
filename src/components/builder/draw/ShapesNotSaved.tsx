"use client";

import { useUnsavedNavigation } from "../../use-unsaved-navigation";
import { Button } from "../../ui/Button";
import { StateCard, StateNews } from "../../ui/StateCard";
import type { DrawSessionApi } from "./use-draw-session";

/** What the map says while drawn shapes stand on it that the server refused:
 * why, and that they can be sent again. */
export function ShapesNotSaved({ session: { waiting, tryAgain, letGo } }: { session: DrawSessionApi }) {
  const refused = waiting.filter((shape) => shape.refused !== undefined);
  const trying = refused.some((shape) => shape.trying);
  const last = refused.at(-1), one = refused.length === 1;
  useUnsavedNavigation(refused.length > 0);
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
