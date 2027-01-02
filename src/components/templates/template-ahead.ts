"use client";

import { useEffect, useMemo, useRef, type FocusEvent, type PointerEvent } from "react";
import { useRouter } from "next/navigation";
import type { TemplateCard } from "@/lib/templates/card";
import { templateDocumentId } from "@/lib/templates/ids";
import { savesData, whenIdle } from "../at-rest";
import { callOffAhead, readAhead } from "../map-ahead";
import { useMapCodeAtRest } from "../map/use-map-code";
import { templateAddress } from "./template-model";

/**
 * What is fetched of a template before it is opened: its page and its map
 * once somebody points at it, and the code of the two as soon as the page it
 * is listed on is at rest. All of it from this server. A version that is not
 * on this server yet is left alone: opening it downloads it first.
 */

/** How long the pointer or the focus rests on a template before it counts:
 * crossing a page of cards asks for nothing. */
export const RESTS_MS = 80;

/** The id of a version's map, which its card does not carry. */
export const templateMapId = ({ id, version }: Pick<TemplateCard, "id" | "version">): string =>
  templateDocumentId({ template: id, version, kind: "map" });

/** The page with what it is served, and its code: what a press would ask for. */
type Router = ReturnType<typeof useRouter>;
const fetchPage = (router: Router, id: string): void => router.prefetch(templateAddress(id), { kind: "full" });

/** For the element a template is pointed at on: its card, with Open in it. */
export function usePointing(card: TemplateCard) {
  const router = useRouter();
  const resting = useRef<ReturnType<typeof setTimeout> | null>(null);
  const { id, version, kind, present } = card;
  const handlers = useMemo(() => {
    const begin = () => {
      moveOn();
      if (!present || savesData()) return;
      fetchPage(router, id);
      // A workflow example opens on its canvas, which draws no map.
      if (kind === "map") readAhead(templateMapId({ id, version }));
    };
    const moveOn = () => {
      if (resting.current) clearTimeout(resting.current);
      resting.current = null;
    };
    const rest = () => {
      moveOn();
      resting.current = setTimeout(begin, RESTS_MS);
    };
    return {
      // A finger does not rest: it goes down.
      onPointerEnter: (event: PointerEvent) => { if (event.pointerType !== "touch") rest(); },
      onPointerLeave: moveOn,
      onPointerDown: (event: PointerEvent) => { if (event.button === 0) begin(); },
      // The finger scrolls the page.
      onPointerCancel: () => { if (kind === "map") callOffAhead(templateMapId({ id, version })); },
      onFocus: rest,
      onBlur: (event: FocusEvent) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) moveOn(); },
      moveOn,
    };
  }, [router, id, version, kind, present]);
  const { moveOn, ...pointed } = handlers;
  useEffect(() => moveOn, [moveOn]);
  return pointed;
}

/** On a page that lists templates: a map's code, and the code of a template's
 * page, which comes with the page of the first map among them. */
export function useTemplateCodeAtRest(hasCome: boolean, templates: readonly TemplateCard[] | null): void {
  const router = useRouter();
  useMapCodeAtRest(hasCome);
  const first = templates?.find((card) => card.present && card.kind === "map")?.id ?? null;
  useEffect(
    () => (hasCome && first !== null && !savesData() ? whenIdle(() => fetchPage(router, first)) : undefined),
    [hasCome, first, router],
  );
}
