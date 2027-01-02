"use client";

import Link from "next/link";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { ItemNotFound } from "../ItemNotFound";
import { openingShown } from "../list-states";
import { loadMapCode } from "../map/map-code";
import { failureFacts, readJson, saysNotFound } from "../read-failure";
import type { Async } from "../ui/AsyncState";
import { ChevronIcon } from "../ui/icons";
import { ListArea } from "../ui/ListArea";
import styles from "./BuilderFallback.module.css";

/** What stands in the place of a map, built or only viewed, until the map is
 * there: that it opens, why it did not, or that there is no such map. The code
 * that draws it is asked for meanwhile, and not after. */
export function MapOpening({ read, onAgain }: { read: Async<unknown>; onAgain: () => void }) {
  const words = useRef<HTMLDivElement>(null);
  useEffect(() => void loadMapCode(), []);
  const gone = read.status === "failed" && saysNotFound(read.failure);
  return (
    <div className={styles.place}>
      {/* On a phone the builder has the whole screen, without the shell's own
          way back. */}
      {!gone && (
        <Link href="/maps" className={styles.back}>
          <ChevronIcon /> Maps
        </Link>
      )}
      {gone ? (
        <div role="alert"><ItemNotFound kind="map" /></div>
      ) : (
        <div className={styles.words} ref={words} tabIndex={-1}>
          <ListArea shown={openingShown(read)} title={words} onAgain={onAgain} />
        </div>
      )}
    </div>
  );
}

/** How long the server may take to say why it did not send the map. */
const WHY_MS = 10_000;

/**
 * The same for the builder, whose own read hands over the message of a failure
 * and nothing else of it. The map is asked for once more to learn what
 * happened. If it comes this time, the builder opens it by itself, once.
 */
export function BuilderOpening({
  mapId,
  failed,
  onAgain,
}: {
  mapId: string;
  /** The message of the read that failed, or none while it goes. */
  failed: string | undefined;
  onAgain: () => void;
}) {
  const [why, setWhy] = useState<Async<unknown> | null>(null);
  if (failed === undefined && why) setWhy(null);
  const cameBack = useRef(false);
  const open = useEffectEvent(onAgain);
  useEffect(() => {
    if (failed === undefined) return;
    const asking = new AbortController();
    let slow = false;
    const timer = setTimeout(() => {
      slow = true;
      asking.abort();
    }, WHY_MS);
    readJson("load the map", `/api/maps/${mapId}`, { cache: "no-store", signal: asking.signal }).then(
      () => {
        if (asking.signal.aborted) return;
        // It is there, and still did not open: then the fault is no read's.
        if (cameBack.current) return setWhy({ status: "failed", error: failed });
        cameBack.current = true;
        open();
      },
      (cause: unknown) => {
        if (slow) setWhy({ status: "failed", error: failed, failure: { status: 504, code: null, words: failed } });
        else if (!asking.signal.aborted) {
          setWhy({ status: "failed", error: cause instanceof Error ? cause.message : failed, failure: failureFacts(cause) });
        }
      },
    ).finally(() => clearTimeout(timer));
    return () => {
      clearTimeout(timer);
      asking.abort();
    };
  }, [failed, mapId]);

  return (
    <MapOpening
      read={why ?? { status: "pending" }}
      onAgain={() => {
        cameBack.current = false;
        onAgain();
      }}
    />
  );
}
