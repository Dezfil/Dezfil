"use client";

import type { MapWithLayers } from "@/lib/metadata/maps";
import { PauseSentence, usePublishedPause } from "@/components/published-pause";
import { LockIcon, PauseIcon } from "@/components/ui/icons";
import { StateBlock } from "@/components/ui/StateCard";
import { PAUSE_LEAD } from "@/lib/publish/published-pause";
import { PreviewButton } from "../../map-preview/preview-door";
import { sendsFilteredRows } from "./filtered-rows";
import { Audience, PublishedSince, sharedFieldsRevision, SharedFields } from "./PublishPopover";
import { ReaderControls } from "./ReaderControls";
import styles from "./PublishPopover.module.css";

/**
 * The publish panel on somebody else's map, for the people who edit it.
 * Publishing is its owner's alone, so the panel says whose it is and offers
 * nothing the server would refuse: what the map shares can be looked up, and
 * the settings of a live publication are drawn and disabled. The link is the
 * owner's to hand out; nobody else is ever sent it.
 */
export function OthersPublication({ map, owner }: { map: MapWithLayers; owner: string }) {
  const pause = usePublishedPause();
  const fields = (heading: string) => (
    <SharedFields
      mapId={map.id}
      revision={sharedFieldsRevision(map)}
      heading={heading}
      filteredRows={sendsFilteredRows(map)}
      locked
      readOnly
    />
  );

  if (!map.published) {
    return (
      <div className={styles.body}>
        <div className={styles.head}>
          <StateBlock icon={<LockIcon />} title={`Only ${owner} can publish this map`} text={`Ask ${owner} when it is ready.`} />
          <PreviewButton className={styles.previewBtn} />
          {pause && <p className={styles.refusal}>{PAUSE_LEAD} Its link opens once the pause is lifted.</p>}
        </div>
        <div className={styles.scroll} data-publish-scroll>
          <div className={styles.rule} />
          {fields("Fields this will share")}
        </div>
      </div>
    );
  }

  return (
    <div className={styles.body}>
      <div className={styles.head}>
        <div className={styles.top}>
          <PublishedSince publishedAt={map.publishedAt} paused={pause !== null} />
          <PreviewButton />
        </div>
        <div className={styles.hero} data-paused={pause ? true : undefined}>
          {pause ? (
            <p className={styles.audience}>
              <PauseIcon />
              Nobody can open its link for now
            </p>
          ) : (
            <Audience tense="present" />
          )}
        </div>
        {pause && <p className={styles.why}><PauseSentence pause={pause} /></p>}
      </div>
      <div className={styles.scroll} data-publish-scroll>
        <StateBlock
          icon={<LockIcon />}
          title={`Only ${owner} can change this`}
          text={`The settings below and unpublishing are up to ${owner}. Ask ${owner} for the link.`}
        />
        {fields("Shared fields")}
        <div className={styles.rule} />
        <ReaderControls mapId={map.id} publishedAt={map.publishedAt} locked why={`Only ${owner} can change this`} />
      </div>
    </div>
  );
}
