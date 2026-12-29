"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useStore, useViewport } from "@xyflow/react";
import { clearRectOf } from "./CanvasFurniture";
import type { NodeMember } from "./graph";
import { hintPlace, hintWidth } from "./hint-place";
import { NAME_GAP, NAME_H, SQUARE, TILE_W } from "./tile-geometry";
import { isMemberNode, type FlowNode, type MemberFlowNode } from "./to-flow";
import styles from "./WorkflowCanvas.module.css";

/**
 * The dark hint of the step a person points at or focuses with the keyboard:
 * every condition true of it, its last successful run, and its inputs from
 * the top port down with what each is set to. It is drawn over the canvas and
 * not in it, so its words keep their size at every zoom and it always stands
 * whole beside the buttons, the panes and the results. The step's own
 * description says the same to assistive technology, and its ports say their
 * names.
 */

/** The member the pointer is on, else the one with the keyboard's focus. */
function useHinted(): string | null {
  const area = useStore((s) => s.domNode);
  const [pointed, setPointed] = useState<string | null>(null);
  const [focused, setFocused] = useState<string | null>(null);
  useEffect(() => {
    if (!area) return;
    const nodeAt = (t: EventTarget | null) => (t instanceof Element ? (t.closest<HTMLElement>(".react-flow__node")?.dataset.id ?? null) : null);
    const over = (e: PointerEvent) => setPointed(nodeAt(e.target));
    const out = (e: PointerEvent) => {
      if (nodeAt(e.relatedTarget) === null) setPointed(null);
    };
    const focus = (e: FocusEvent) => setFocused(e.target instanceof Element && e.target.matches(":focus-visible") ? nodeAt(e.target) : null);
    const blur = () => setFocused(null);
    area.addEventListener("pointerover", over);
    area.addEventListener("pointerout", out);
    area.addEventListener("focusin", focus);
    area.addEventListener("focusout", blur);
    return () => {
      area.removeEventListener("pointerover", over);
      area.removeEventListener("pointerout", out);
      area.removeEventListener("focusin", focus);
      area.removeEventListener("focusout", blur);
    };
  }, [area]);
  return pointed ?? focused;
}

export function HintWords({ member }: { member: NodeMember }) {
  return (
    <>
      {member.disclosure}
      {member.ports.map((p) => (
        <span key={p.name} className={styles.hintInput} data-hint-input={p.name}>
          {p.label}: {p.value ? <span className={styles.hintName}>{p.value}</span> : "not set"}
        </span>
      ))}
    </>
  );
}

export function NodeHint({ nodes }: { nodes: FlowNode[] }) {
  const id = useHinted();
  const node = nodes.find((n) => n.id === id);
  if (!node || node.type !== "badge" || node.dragging) return null;
  return <Hint key={node.id} node={node} member={node.data.member} others={nodes.filter(isMemberNode).filter((n) => n.id !== node.id)} />;
}

function Hint({ node, member, others }: { node: MemberFlowNode; member: NodeMember; others: MemberFlowNode[] }) {
  const area = useStore((s) => s.domNode);
  const { x, y, zoom } = useViewport();
  const ref = useRef<HTMLSpanElement>(null);
  // Measured and placed in the frame that draws it, again whenever the canvas
  // or its tiles move.
  useLayoutEffect(() => {
    const el = ref.current;
    const host = area?.closest<HTMLElement>("[data-workflow-canvas]");
    if (!el || !area || !host) return;
    const origin = area.getBoundingClientRect();
    const boxOf = (n: MemberFlowNode) => {
      const left = origin.left + x + n.position.x * zoom;
      const top = origin.top + y + n.position.y * zoom;
      return { left, top, right: left + TILE_W * zoom, bottom: top + (SQUARE.h + NAME_GAP + NAME_H) * zoom };
    };
    const words = area.querySelector(`.react-flow__node[data-id="${CSS.escape(node.id)}"] [data-tile-words]`)?.getBoundingClientRect();
    const tile = boxOf(node);
    const free = clearRectOf(host);
    const heightAt = (width: number) => {
      el.style.maxWidth = `${width}px`;
      return el.offsetHeight;
    };
    heightAt(hintWidth(free, heightAt));
    const minimap = host.querySelector("[data-minimap]")?.getBoundingClientRect();
    const place = hintPlace(
      { ...tile, bottom: words && words.height > 0 ? words.bottom : tile.bottom },
      { width: el.offsetWidth, height: el.offsetHeight },
      free,
      [...others.map(boxOf), ...(minimap ? [minimap] : [])],
    );
    el.style.left = `${place.left - origin.left}px`;
    el.style.top = `${place.top - origin.top}px`;
  });
  return (
    <span ref={ref} className={styles.hint} aria-hidden="true" data-node-hint={node.id}>
      <HintWords member={member} />
    </span>
  );
}
