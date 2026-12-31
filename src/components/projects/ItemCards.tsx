"use client";

import { LastChanged } from "../sharing/LastChanged";
import { useOpenPage } from "../auth/open-page";
import type { MapOverview } from "../api";
import { IconOpen, MapPlaceholder } from "../gallery-icons";
import { LayerCount } from "../LayerCount";
import { MapStrip } from "../MapStrip";
import { PublishChip } from "../PublishChip";
import { usePublishedPause } from "../published-pause";
import { nodeWord, sourceWord, type WorkflowListing } from "../workflow-model";
import { WorkflowStatusChip } from "../WorkflowStatusChip";
import { WorkflowThumb } from "../WorkflowThumb";
import { OwnerPill } from "../sharing/PeopleMarks";
import type { PersonLabel } from "../sharing/people";
import { lastRunLabel } from "./home-model";
import gallery from "../gallery.module.css";
import { formatRelativeTime } from "../when";
import styles from "./ItemCards.module.css";

/**
 * A map's and a workflow's card as a project's home draws them: the card
 * is one link named for its item, someone else's carries its owner's pill
 * in the corner, and a published map its published view's link beside the
 * card. The card keeps its time on hover wherever it stands. Presentation
 * only: the host owns the reads.
 */

/** A card's frame: the gallery's card that keeps its time on hover. */
export function CardFrame({
  kind,
  children,
}: {
  kind: "map" | "workflow" | "dataset";
  children: React.ReactNode;
}) {
  return (
    <article className={`${gallery.card} ${styles.itemCard}`} data-sec-card={kind}>
      {children}
    </article>
  );
}

/** A card's link body: role=link, Enter opens (the shipped idiom). */
export function CardLink({
  label,
  href,
  children,
}: {
  label: string;
  href: string;
  children: React.ReactNode;
}) {
  const openPage = useOpenPage();
  return (
    <div
      role="link"
      tabIndex={0}
      aria-label={label}
      className={gallery.cardLink}
      onClick={() => openPage(href)}
      onKeyDown={(e) => {
        if (e.key === "Enter") openPage(href);
      }}
    >
      {children}
    </div>
  );
}

/** The card's name and when it last changed. On a project's page each has a
 * line of its own, so that a long name can be read; elsewhere they share one. */
export function CardName({ name, onProject = false, children }: { name: string; onProject?: boolean; children: React.ReactNode }) {
  return (
    <div className={onProject ? styles.nameAlone : gallery.cardTop}>
      <span className={gallery.cardName} title={name}>
        {name}
      </span>
      <span className={onProject ? styles.when : gallery.cardWhen} data-card-when>
        {children}
      </span>
    </div>
  );
}

/** The picture's height a project's home draws; another host may draw it
 * taller. */
const STRIP_HEIGHT = 112;

export function MapCard({
  map: m,
  owner,
  stripHeight = STRIP_HEIGHT,
  onProject,
  act,
}: {
  map: MapOverview;
  owner: PersonLabel | null;
  stripHeight?: number;
  /** Whether the card stands on a project's page. */
  onProject?: boolean;
  /** What the page can do with it, beside its published view. */
  act?: React.ReactNode;
}) {
  return (
    <CardFrame kind="map">
      <CardLink label={`Open ${m.name}`} href={`/maps/${m.id}`}>
        <div className={gallery.strip} style={{ height: stripHeight }} data-strip>
          <MapStrip map={m} />
        </div>
        <div className={gallery.cardBody}>
          <CardName name={m.name} onProject={onProject}>
            <LastChanged value={m} />
          </CardName>
          <div className={gallery.cardChips}>
            <PublishChip published={m.published} />
            <LayerCount count={m.layerCount} colors={m.layerColors} />
          </div>
        </div>
      </CardLink>
      {owner && <OwnerPill owner={owner} placement="corner" />}
      {(act || m.publishToken) && (
        <div className={gallery.acts}>
          {act}
          {m.publishToken && <PublishedLink map={m} />}
        </div>
      )}
    </CardFrame>
  );
}

/** The way to a map's published page: none while the pages are paused, since
 * its owner would read "Map unavailable" there too. */
export function PublishedLink({ map: m }: { map: MapOverview }) {
  if (usePublishedPause()) return null;
  return (
    <a
      className={styles.pubAct}
      href={`/v/${m.publishToken}`}
      target="_blank"
      rel="noreferrer"
      data-hint="Open the published view"
      aria-label={`Open the published view of ${m.name}`}
      onClick={(e) => e.stopPropagation()}
    >
      <IconOpen />
    </a>
  );
}

export function WorkflowCard({
  workflow: w,
  lastRun,
  groupOf,
  owner,
  stripHeight = STRIP_HEIGHT,
  onProject,
  act,
}: {
  owner: PersonLabel | null;
  workflow: WorkflowListing;
  /** The newest run's start, null for none, "unreadable" when the history
   * could not be read, "pending" while it is being read: the glyph alone
   * until it answers, never "Never run". */
  lastRun: string | null | "unreadable" | "pending";
  groupOf: (operation: string) => string | null;
  stripHeight?: number;
  /** Whether the card stands on a project's page. */
  onProject?: boolean;
  /** What the page can do with it. */
  act?: React.ReactNode;
}) {
  return (
    <CardFrame kind="workflow">
      <CardLink label={`Open ${w.name}`} href={`/workflows/${w.id}`}>
        <div className={gallery.strip} style={{ height: stripHeight }} data-strip>
          {/* No nodes, no graph to draw: the chart paper alone. */}
          {w.steps.length > 0 ? <WorkflowThumb steps={w.steps} groupOf={groupOf} /> : <MapPlaceholder />}
          <span className={gallery.overlay}>
            <b>
              <span className={gallery.num}>{w.summary.nodes}</span>{" "}
              {nodeWord(w.summary.nodes)}
              {w.summary.sources > 0 && (
                <>
                  {" · "}
                  <span className={gallery.num}>{w.summary.sources}</span>{" "}
                  {sourceWord(w.summary.sources)}
                </>
              )}
            </b>
          </span>
        </div>
        <div className={gallery.cardBody}>
          <CardName name={w.name} onProject={onProject}>
            <LastChanged value={w} />
          </CardName>
          <div className={gallery.cardChips}>
            <WorkflowStatusChip summary={w.summary} />
            {/* The status beside it says already that nothing ran. */}
            {!(lastRun === null && onProject) && !(w.summary.status === "never_run" && (lastRun === null || lastRun === "pending")) && (
              <span
                className={gallery.chip}
                title={
                  lastRun === "unreadable"
                    ? "The run history couldn't be read"
                    : undefined
                }
                data-last-run
              >
                {lastRunLabel(lastRun === "pending" ? "unreadable" : lastRun, formatRelativeTime)}
              </span>
            )}
          </div>
        </div>
      </CardLink>
      {owner && <OwnerPill owner={owner} placement="corner" />}
      {act && <div className={gallery.acts}>{act}</div>}
    </CardFrame>
  );
}
