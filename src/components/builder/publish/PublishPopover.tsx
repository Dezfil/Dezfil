"use client";
import { Fragment, useCallback, useEffect, useLayoutEffect, useState } from "react";
import { isUntitled } from "@/lib/map-name";
import type { MapWithLayers } from "@/lib/metadata/maps";
import { PauseSentence, usePublishedPause } from "@/components/published-pause";
import { useInstanceRule, useRuleRefusal } from "@/components/use-instance-rules";
import { PAUSE_LEAD } from "@/lib/publish/published-pause";
import { AsyncState, useAsync } from "@/components/ui/AsyncState";
import { MapNameField } from "@/components/MapNameField";
import { SharedDatasets } from "@/components/SharedDatasets";
import { Button } from "@/components/ui/Button";
import { ErrorNote } from "@/components/ui/ErrorNote";
import { Checkbox, Textarea } from "@/components/ui/Field";
import {
  CaretIcon,
  CheckIcon,
  CopyIcon,
  ExternalIcon,
  GlobeIcon,
  PauseIcon,
} from "@/components/ui/icons";
import { PreviewButton } from "../../map-preview/preview-door";
import { useDraft } from "./draft-choices";
import { fieldsHeading } from "./fields-words";
import { sendsFilteredRows } from "./filtered-rows";
import { ReaderControls } from "./ReaderControls";
import { ReaderOptions } from "./ReaderOptions";
import { readSharedFields, useFieldsSave, type LayerFieldsStatement } from "./shared-fields";
import { UnpublishQuestion } from "./UnpublishQuestion";
import { keptBack, UnseenLayers, unseenNote } from "./UnseenLayers";
import { useUndrawn } from "./undrawn";
import { usePublish } from "./use-publish";
import { formatRelativeTime } from "../../when";
import { UnsavedThing, useUnsavedMap } from "../unsaved/marks";
import { useWaits } from "../unsaved/use-waits";
import styles from "./PublishPopover.module.css";

/** The disclosure row's counts: published layers, and their fields. A
 * layer that readers go without appears in the detail and in neither number;
 * when any published layer's fields are unresolvable the field count is
 * withheld rather than understated. */
function summarize(layers: LayerFieldsStatement[], readOnly: boolean): string {
  const published = layers.filter((l) => !keptBack(l, readOnly));
  const layerCount = `${published.length} ${published.length === 1 ? "layer" : "layers"}`;
  if (published.some((l) => l.error)) return layerCount;
  const fields = published.reduce((n, l) => n + (l.fields?.length ?? 0), 0);
  return `${layerCount} · ${fields} ${fields === 1 ? "field" : "fields"}`;
}

/**
 * What each layer shares when this map is published — read from the API's
 * statement, never computed client-side, so the panel and the wire cannot
 * disagree. The editor writes the layer's published-field list through
 * the same PATCH lane every caller uses.
 *
 * Presentation is a quiet row: the statement loads when the popover
 * opens so the closed row can carry its counts, and a refresh keeps
 * showing the last statement while the next one loads — only the first
 * load and a failure render through the async contract.
 */
export function SharedFields({
  mapId,
  revision,
  published,
  filteredRows,
  locked,
  readOnly = false,
  onLayerChange,
}: {
  mapId: string;
  /** Changes whenever the map or its layers change — the statement
   * refreshes while the popover is open, so it keeps matching the
   * wire. */
  revision: string;
  /** Readers have the fields already, or will once the map is published. */
  published: boolean;
  /** Readers receive rows that a filter on the map hides. */
  filteredRows: boolean;
  /** Held by the instance's rule on who may publish, or by a map that waits
   * for a reload: shown, not changed. */
  locked: boolean;
  /** On somebody else's map: which fields each layer shares can be looked
   * up, and nothing offers to edit them. */
  readOnly?: boolean;
  onLayerChange?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const undrawn = useUndrawn();

  const { state, retry } = useAsync<LayerFieldsStatement[]>(
    useCallback(() => readSharedFields(mapId, published), [mapId, published]),
    `${mapId}|${revision}`,
  );
  const { busy, unsaved, save, dismiss } = useFieldsSave(mapId, published, () => {
    retry();
    onLayerChange?.();
  });

  // The last loaded statement, kept on screen while a refresh is in
  // flight — a checkbox toggle must not collapse the list into a spinner.
  // Adjusted during render behind a guard (React's documented pattern for
  // state derived from a changing value).
  const [lastReady, setLastReady] = useState<LayerFieldsStatement[] | null>(
    null,
  );
  if (state.status === "ready" && state.value !== lastReady) {
    setLastReady(state.value);
  }
  const shown = state.status === "ready" ? state.value : lastReady;
  // While the shown statement is the retained one, edits are locked: a
  // toggle derives the next list from `layer.list`, and deriving it from
  // a stale statement could resurrect the previous edit.
  const settling = state.status !== "ready";

  const toggleField = (layer: LayerFieldsStatement, field: string) => {
    // Edit the raw list, seeded from the effective set on the first
    // toggle out of derived mode. Membership is the author's — a listed
    // field the style currently requires stays listed.
    const current = layer.list ?? (layer.fields ?? []).map((f) => f.name);
    const next = current.includes(field)
      ? current.filter((f) => f !== field)
      : [...current, field];
    void save(layer.layerId, field, next);
  };

  const detail = (layers: LayerFieldsStatement[]) => (
    <div className={styles.fieldsBody}>
      {layers.map((layer) => {
        const isOpen = editing === layer.layerId;
        const edits = isOpen && !layer.hidden && !layer.error;
        // A change that was not saved says so under its own tick; under the
        // layer where that tick is not on the screen, or was a button.
        const notes = unsaved.filter((one) => one.layerId === layer.layerId);
        const ticks = edits ? (layer.available ?? []) : [];
        const said = (here: typeof notes) =>
          here.map((one) => <ErrorNote key={one.field ?? ""} message={one.message} onDismiss={() => dismiss(one)} />);
        return (
          <div key={layer.layerId} className={styles.fieldsLayer}>
            <div className={styles.layerLine}>
              <span className={styles.layerName}>{layer.name}</span>
              {unseenNote(layer) ? (
                <span className={styles.layerNote}>{unseenNote(layer)}</span>
              ) : layer.error ? (
                <span className={styles.layerNote}>fields unavailable</span>
              ) : (
                <>
                  <span className={styles.layerCount}>
                    {(layer.fields ?? []).length}{" "}
                    {(layer.fields ?? []).length === 1 ? "field" : "fields"}
                    {layer.mode === "list" ? " · custom" : ""}
                  </span>
                  <button
                    className={styles.layerEdit}
                    onClick={() => setEditing(isOpen ? null : layer.layerId)}
                  >
                    {readOnly ? (isOpen ? "Hide" : "Show") : isOpen ? "Done" : "Edit"}
                  </button>
                </>
              )}
            </div>
            {edits && (
              <div className={styles.editor}>
                {(layer.available ?? []).length === 0 ? (
                  <p className={styles.editorNote}>
                    Computed cells share only their aggregate values.
                  </p>
                ) : (
                  (layer.available ?? []).map((name) => {
                    const entry = (layer.fields ?? []).find(
                      (f) => f.name === name,
                    );
                    return (
                      <Fragment key={name}>
                        <Checkbox
                          className={styles.fieldOption}
                          checked={entry !== undefined}
                          disabled={busy || settling || locked || readOnly || entry?.required}
                          onChange={() => toggleField(layer, name)}
                          label={
                            <>
                              <span className={styles.fieldName}>{name}</span>
                              {entry?.required && (
                                <span className={styles.fieldRequired}>
                                  needed to render
                                </span>
                              )}
                            </>
                          }
                        />
                        {said(notes.filter((one) => one.field === name))}
                      </Fragment>
                    );
                  })
                )}
                {layer.mode === "list" && !readOnly && (
                  <Button
                    variant="quiet"
                    className={styles.resetBtn}
                    disabled={busy || settling || locked}
                    onClick={() => void save(layer.layerId, null, null)}
                  >
                    Reset to automatic
                  </Button>
                )}
              </div>
            )}
            {said(notes.filter((one) => one.field === null || !ticks.includes(one.field)))}
          </div>
        );
      })}
    </div>
  );

  return (
    <div className={styles.fields}>
      <button
        className={styles.fieldsRow}
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        <span className={styles.fieldsCaret} data-open={open || undefined}>
          <CaretIcon />
        </span>
        {fieldsHeading(published)}
        {shown !== null && (
          <span className={styles.fieldsCount}>{summarize(shown, readOnly)}</span>
        )}
      </button>
      {shown && <UnseenLayers layers={shown} undrawn={undrawn} published={published} readOnly={readOnly} className={styles.readerNote} />}
      <SharedDatasets mapId={mapId} revision={revision} className={styles.readerNote} />
      {filteredRows && (
        <p className={styles.readerNote}>
          Rows hidden by a number or time filter are still sent to readers. To
          keep them back, leave them out in the layer&apos;s query.
        </p>
      )}
      {open &&
        (shown === null ? (
          <AsyncState state={state} onRetry={retry}>
            {detail}
          </AsyncState>
        ) : (
          <>
            {state.status === "failed" && (
              <ErrorNote message={state.error} onRetry={retry} />
            )}
            {detail(shown)}
          </>
        ))}
    </div>
  );
}

/** True only when the text actually reached the clipboard — a denied or
 * absent clipboard must not be confirmed as a copy. */
async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

/** A confirmation that shows, then withdraws itself (the feedback role). */
function useTransientFlag(): [boolean, () => void] {
  const [on, setOn] = useState(false);
  useEffect(() => {
    if (!on) return;
    const timer = setTimeout(() => setOn(false), 2000);
    return () => clearTimeout(timer);
  }, [on]);
  return [on, useCallback(() => setOn(true), [])];
}

/** The embed view: the published link written out as an
 * iframe snippet — nothing the link does not already permit, and no new
 * server capability behind it. */
function EmbedView({
  url,
  mapName,
  paused,
  listed,
  onBack,
}: {
  url: string;
  mapName: string;
  paused: boolean;
  /** Embedding is limited to the sites an admin listed. */
  listed: boolean;
  onBack: () => void;
}) {
  const [copied, flagCopied] = useTransientFlag();
  // The embed marker: the same link, told it is embedded, so the marked
  // view renders the reduced control set. It is added here and not to
  // `url` — that value is also the copy-link hero, the Open link and the
  // published-url attribute, none of which are embeds.
  const embedUrl = `${url}?embed=1`;
  const snippet = `<iframe src="${embedUrl}" width="100%" height="480" style="border:0" title="${mapName.replace(/"/g, "&quot;")}" loading="lazy" allowfullscreen></iframe>`;

  return (
    <div className={styles.embed}>
      <button className={styles.backBtn} onClick={onBack} autoFocus>
        <span className={styles.backCaret} aria-hidden>
          <CaretIcon />
        </span>
        Back
      </button>
      <h2 className={styles.embedTitle}>Embed this map</h2>
      <p className={styles.embedText}>
        Paste this into any page. {paused ? "The map shows there once the pause is lifted." : "The map stays live at this link."}
      </p>
      {listed && (
        <p className={styles.embedText}>Only the sites an admin has listed show it.</p>
      )}
      <Textarea
        className={styles.snippet}
        value={snippet}
        readOnly
        rows={5}
        aria-label="Embed code"
        onFocus={(e) => e.currentTarget.select()}
      />
      <Button
        variant="primary"
        className={styles.copyBtn}
        onClick={() => {
          void copyText(snippet).then((ok) => ok && flagCopied());
        }}
      >
        {copied ? <CheckIcon /> : <CopyIcon />}
        {copied ? "Code copied" : "Copy code"}
      </Button>
    </div>
  );
}

/** The audience is a statement, not a control: there is one
 * answer until auth exists, and a picker would promise access rules the
 * product does not have. */
export function Audience({ tense }: { tense: "present" | "future" }) {
  return (
    <p className={styles.audience}>
      <GlobeIcon />
      {tense === "present"
        ? "Anyone with the link can view"
        : "Anyone with the link will be able to view"}
    </p>
  );
}

/** Whether the map is live or paused, and since when. The elapsed label
 * ticks while the popover stays open: one re-render a minute, so "just now"
 * does not outlive the minute. */
export function PublishedSince({ publishedAt, paused }: { publishedAt: string | null; paused: boolean }) {
  const [, setMinute] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => setMinute((m) => m + 1), 60_000);
    return () => clearInterval(timer);
  }, []);
  return (
    <span className={styles.live} data-paused={paused ? true : undefined}>
      {paused ? <PauseIcon /> : <span className={styles.liveDot} aria-hidden />}
      {paused ? "Paused" : "Published"}
      {publishedAt && (
        <span className={styles.ago}>
          {" "}
          · {paused && "published "}{formatRelativeTime(publishedAt)}
        </span>
      )}
    </span>
  );
}

/** Anything that can move the shared-field statement: map-level config
 * (timeline, widgets) and every layer's durable state and visibility. */
export function sharedFieldsRevision(map: MapWithLayers): string {
  return `${map.updatedAt}|${map.layers
    .map((l) => `${l.id}:${l.updatedAt}:${l.visible ? 1 : 0}`)
    .join(",")}`;
}

/** The popover's content for the map's owner, rebuilt to the ratified
 * direction: the link is the hero, the audience lives inside it,
 * shared fields keep one quiet row, and the footer holds the
 * destructive exit. Under a draft's button stands what its readers will be
 * able to do, and the one request that publishes the map takes it along. */
export function PublishPopover({
  map,
  onChange,
  onHold,
}: {
  map: MapWithLayers;
  onChange: () => void;
  /** Told while the Unpublish question is up, so the panel holding this
   * content keeps its dismissal for the question. */
  onHold?: (held: boolean) => void;
}) {
  // A map nobody has named asks for its name here, with the present one to
  // type over. An emptied field keeps it. What is typed outlives the panel.
  const { typedName, onTypeName } = useUnsavedMap();
  const [name, setName] = useState(typedName ?? map.name);
  const typeName = (typed: string) => { setName(typed); onTypeName(typed); };
  const [copied, flagCopied] = useTransientFlag();
  const [error, setError] = useState<string | null>(null);
  const [view, setView] = useState<"main" | "embed">("main");
  const [asking, setAsking] = useState(false);
  const draft = useDraft(map);
  useLayoutEffect(() => {
    if (!asking) return;
    onHold?.(true);
    return () => onHold?.(false);
  }, [asking, onHold]);
  // Who may publish, as the instance's rule has it for this person: when it
  // holds them back, publishing and changing a live publication wait, and a
  // published map keeps its link, its embed and Unpublish.
  // Nobody publishes or unpublishes a map that waits for a reload.
  const rule = useRuleRefusal("publishing.publish"), waits = useWaits();
  const refusal = waits ?? rule;
  // Which other sites may frame a published page: under Off there is no
  // embed to offer, and under Listed sites the view says only they show it.
  const embedding = useInstanceRule("publishing.embedding");
  const embedOffered = embedding !== "off";
  const pause = usePublishedPause();

  // Unpublishing while the embed view is up: there is nothing left to
  // frame, so the view falls back (render-phase adjust, guarded).
  if (view === "embed" && !map.publishToken) setView("main");

  const revision = sharedFieldsRevision(map);

  const url = map.publishToken
    ? `${typeof window !== "undefined" ? window.location.origin : ""}/v/${map.publishToken}`
    : null;

  const send = usePublish(map, draft, onChange);
  const publish = async () => {
    setError(null);
    const token = await send(name);
    if (token && await copyText(`${window.location.origin}/v/${token}`)) flagCopied();
  };

  const copy = async () => {
    if (!url) return;
    if (await copyText(url)) flagCopied();
  };

  if (map.publishToken && view === "embed" && url && embedOffered) {
    return <EmbedView url={url} mapName={map.name} paused={pause !== null} listed={embedding === "listed"} onBack={() => setView("main")} />;
  }

  const errorNote = error && (
    <ErrorNote message={error} onDismiss={() => setError(null)} />
  );

  // The head (the status, the link and its copy, or the Publish button)
  // stays put; everything under it scrolls inside the panel, which ends
  // above the window's bottom edge.
  return (
    <div className={styles.body}>
      {map.published ? (
        <>
          <div className={styles.head}>
            {errorNote}
            <div className={styles.top}>
              <PublishedSince publishedAt={map.publishedAt} paused={pause !== null} />
              {pause ? <PreviewButton /> : url && (
                <a
                  className={styles.openLink}
                  href={url}
                  target="_blank"
                  rel="noreferrer"
                >
                  Open <ExternalIcon />
                </a>
              )}
            </div>
            <div className={styles.hero} data-paused={pause ? true : undefined}>
              {url && (
                <>
                  <div className={styles.url} data-publish-url={url}>
                    {url.replace(/^https?:\/\//, "")}
                  </div>
                  <Button
                    variant={pause ? "secondary" : "primary"}
                    className={styles.copyBtn}
                    onClick={() => void copy()}
                  >
                    {copied ? <CheckIcon /> : <CopyIcon />}
                    {copied ? "Link copied" : "Copy link"}
                  </Button>
                </>
              )}
              {pause ? (
                <p className={styles.audience}>
                  <PauseIcon />
                  Nobody can open this link for now
                </p>
              ) : <Audience tense="present" />}
            </div>
            {pause && <p className={styles.why}><PauseSentence pause={pause} /></p>}
          </div>
          <div className={styles.scroll} data-publish-scroll>
            {refusal && <p className={styles.refusal}>{refusal}</p>}
            <SharedFields
              mapId={map.id}
              revision={revision}
              published
              filteredRows={sendsFilteredRows(map)}
              locked={!!refusal}
              onLayerChange={onChange}
            />
            <div className={styles.rule} />
            <ReaderControls
              mapId={map.id}
              publishedAt={map.publishedAt}
              locked={!!refusal}
              why={refusal}
              onError={setError}
            />
            <div className={styles.rule} />
            <div className={styles.foot}>
              {url && embedOffered && (
                <Button variant="quiet" onClick={() => setView("embed")}>
                  Embed
                </Button>
              )}
              <Button
                variant="quiet"
                className={styles.unpublish}
                disabled={waits !== null}
                onClick={() => setAsking(true)}
              >
                Unpublish
              </Button>
            </div>
            {asking && (
              <UnpublishQuestion
                mapId={map.id}
                mapName={map.name}
                onClose={() => setAsking(false)}
                onUnpublished={() => {
                  setAsking(false);
                  onChange();
                }}
              />
            )}
          </div>
        </>
      ) : (
        <>
          <div className={styles.head}>
            {draft.note && <ErrorNote message={draft.note} onDismiss={() => draft.tell({ note: null })} />}
            {isUntitled(map.name) && !rule && <MapNameField value={name} disabled={draft.publishing || waits !== null} mark={<UnsavedThing id="typed-name" />} onChange={typeName} onEnter={() => void publish()} />}
            <div className={styles.unpub}>
              <Button
                variant="primary"
                size="chrome"
                className={styles.publishBtn}
                onClick={() => void publish()}
                busy={draft.publishing}
                disabled={!!refusal}
              >
                {copied ? "Link copied" : "Publish map"}
              </Button>
              <PreviewButton className={styles.previewBtn} />
              {refusal && <p className={styles.refusal}>{refusal}</p>}
              {pause
                ? <p className={styles.refusal}>{PAUSE_LEAD} Its link opens once the pause is lifted.</p>
                : <Audience tense="future" />}
            </div>
          </div>
          <div className={styles.scroll} data-publish-scroll>
            <div className={styles.rule} />
            {/* A map not yet published has no publication to change: its
                fields stay its author's to arrange under any rule. */}
            <SharedFields
              mapId={map.id}
              revision={revision}
              published={false}
              filteredRows={sendsFilteredRows(map)}
              locked={waits !== null}
              onLayerChange={onChange}
            />
            <div className={styles.rule} />
            <ReaderOptions value={draft.choices} locked={draft.publishing || !!refusal} why={refusal} onChange={draft.pick} />
          </div>
        </>
      )}
    </div>
  );
}
