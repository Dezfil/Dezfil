"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { usePathname } from "next/navigation";
import { contributePath, releasePath } from "@/components/shell/path-model";
import { useHeaderReach } from "@/components/shell/use-header-reach";
import { createPortal } from "react-dom";
import type { MapWithLayers } from "@/lib/metadata/maps";
import { historyOff as offOf, type HistoryOff, type SharedHistory } from "./shared-history";
import { SharedHistoryControls } from "./SharedHistoryControls";
import { useContext } from "react";
import { DocumentEditorContext } from "../document-editor-context";
import { TextInput } from "../ui/Field";
import { PreviewIcon } from "../ui/icons";
import { usePublishedPause } from "../published-pause";
import { AssistantDoor, type AssistantDoorProps } from "./assistant/AssistantDoor";
import { PublishControl } from "./publish/PublishControl";
import type { LayerRenderData } from "@/lib/layer-service";
import { ExportControl } from "./export/ExportControl";
import type { ToolsDoorState } from "./drawer/ToolsControl";
import { useBuilderPhone } from "./phone/builder-phone";
import { PhoneChrome } from "./phone/PhoneChrome";
import type { LayerDataDownloadPort } from "./use-layer-data-downloads";
import { HeadAttribution } from "../sharing/HeadAttribution";
import { acceptedDocumentFacts } from "../accepted-document-facts";
import { PathOwnerMark } from "../sharing/PeopleMarks";
import type { PersonLabel } from "../sharing/people";
import styles from "./MapBuilder.module.css";

/** The builder's fixed chrome, out of MapBuilder (the
 * decomposition habit's at-touch slice): the header contributions. The
 * assistant surface moved on to its own module —
 * `assistant/AssistantShell.tsx`. */

const subscribeNever = () => () => {};

/**
 * The builder's header contributions: the shell owns the header DOM; the
 * builder portals its breadcrumb tail (the bold, inline-editable map name)
 * and its action set into the shell's slot elements.
 *
 * The card carries the path and nothing else: the saving indication and the
 * notice channel moved to the stage's own chip, and with them the width the
 * card reserved for text nobody could see.
 */
export function HeaderChrome({
  map,
  projectId,
  history,
  historyOff,
  onUndo,
  onRedo,
  onRename,
  assistant,
  tools,
  onPublishChange,
  onExportImage,
  imageExportAvailable,
  renders,
  layerDataDownloads,
}: {
  map: MapWithLayers;
  /** The map's project; the shell's path reads it. */
  projectId: string | null;
  history: SharedHistory;
  /** Why Undo and Redo are off, from a host that knows more of it than the
   * sequence of writes does, such as who saved the newer version. */
  historyOff?: HistoryOff | null;
  onUndo: () => void;
  onRedo: () => void;
  onRename: (name: string) => void;
  /** The assistant's door: rendered here, in the ordered
   * action group, at the position Fit to data vacated. */
  assistant: AssistantDoorProps;
  /** The Tools door's own facts, for a phone, where it stands beside the
   * assistant's over the map. In the header the drawer mounts it. */
  tools: ToolsDoorState;
  onPublishChange: () => void;
  /** Opens the export image card through its independent framing guard. */
  onExportImage?: () => boolean;
  /** Rechecks image framing from the live camera/canvas when Export opens,
   * and again once the instance's latest defaults are read. */
  imageExportAvailable?: (onAnswer?: (available: boolean) => void) => boolean;
  /** The builder's render records, so the export menu's layer rows
   * can say how much each layer draws. */
  renders: Record<string, LayerRenderData | undefined>;
  layerDataDownloads: LayerDataDownloadPort;
}) {
  const editor = useContext(DocumentEditorContext);
  const phone = useBuilderPhone();
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(map.name);
  // Escape abandons a rename in progress; the blur that follows must not
  // commit the draft (found during verification).
  const renameCancelled = useRef(false);

  const mounted = useSyncExternalStore(
    subscribeNever,
    () => true,
    () => false,
  );

  const pathname = usePathname();
  // The shell's path model: the builder contributes its name and
  // membership; the title and the project segment follow.
  useEffect(() => {
    contributePath(pathname, { name: map.name, projectId });
    return () => releasePath(pathname);
  }, [pathname, map.name, projectId]);

  // The header card reaches at least the layer pane's right edge:
  // measured from the pane itself, released when the builder leaves.
  useHeaderReach(() =>
    document.querySelector<HTMLElement>("[data-builder-pane]"),
  );

  // While published maps are paused the page behind the link opens for nobody.
  const paused = usePublishedPause() !== null;
  const viewUrl = map.publishToken && !paused ? `/v/${map.publishToken}` : null;

  if (!mounted) return null;
  const saving = !!editor?.sequence.pending, off = historyOff ?? offOf(editor?.sequence);
  if (phone !== null) {
    return <PhoneChrome map={map} history={history} saving={saving} off={off} onUndo={onUndo} onRedo={onRedo} assistant={assistant} tools={tools} onPublishChange={onPublishChange} />;
  }
  // The shell header owns the slot DOM; it exists once the layout mounted.
  const crumbSlot = document.getElementById("header-crumb-slot");
  const leftSlot = document.getElementById("header-actions-left");
  const rightSlot = document.getElementById("header-actions-right");
  if (!crumbSlot || !leftSlot || !rightSlot) return null;

  const crumbTail = (
    <span className={styles.crumbTail}>
      <span className={styles.crumbSep}>/</span>
      {editing ? (
        <TextInput
          tier="place"
          className={styles.nameInput}
          value={value}
          autoFocus
          aria-label="Map name"
          onChange={(e) => setValue(e.target.value)}
          onBlur={() => {
            setEditing(false);
            if (!renameCancelled.current && value.trim()) {
              onRename(value.trim());
            }
            renameCancelled.current = false;
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") e.currentTarget.blur();
            if (e.key === "Escape") {
              renameCancelled.current = true;
              e.currentTarget.blur();
            }
          }}
        />
      ) : (
        <button
          className={styles.name}
          /* **The name, then what clicking does**. The button truncates
             — at 300 px always, and sooner now that the header card yields
             before the actions do — so the tooltip has to be able to say what
             was cut off. A tooltip that only said "Rename map" left a
             truncated name with nowhere to be read in full. */
          title={`Rename ${map.name}`}
          onClick={() => {
            setValue(map.name);
            setEditing(true);
          }}
        >
          {map.name}
        </button>
      )}
      <PathOwnerMark owner={(map as { owner?: PersonLabel }).owner} />
      <HeadAttribution value={acceptedDocumentFacts(map)} />
    </span>
  );

  const leftActions = (
    <>
      <SharedHistoryControls history={history} saving={saving} off={off} onUndo={onUndo} onRedo={onRedo} />
      <AssistantDoor {...assistant} className={styles.chromeBtn} />
      {viewUrl && (
        <a
          className={styles.chromeBtn}
          href={viewUrl}
          target="_blank"
          rel="noreferrer"
          aria-label="Preview"
          data-hint="Preview"
        >
          <PreviewIcon />
          <span>Preview</span>
        </a>
      )}
    </>
  );

  const rightActions = (
    <>
      {/* Export beside Publish: "take something out" and "share
          something live" stay separate controls. */}
      <ExportControl
        map={map}
        renders={renders}
        chromeClassName={styles.chromeBtn}
        onExportImage={onExportImage}
        imageExportAvailable={imageExportAvailable}
        layerDataDownloads={layerDataDownloads}
      />
      <PublishControl map={map} onChange={onPublishChange} />
    </>
  );

  return (
    <>
      {createPortal(crumbTail, crumbSlot)}
      {createPortal(leftActions, leftSlot)}
      {createPortal(rightActions, rightSlot)}
    </>
  );
}
