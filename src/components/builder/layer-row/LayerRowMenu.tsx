"use client";

import { useId, useState } from "react";
import { Menu, MenuItem, MenuLine, useAskAgain } from "../../ui/Menu";
import {
  ChevronIcon,
  CodeIcon,
  CopyIcon,
  MoreIcon,
  PencilIcon,
  TrashIcon,
} from "../../ui/icons";
import { IconDownload } from "../../gallery-icons";
import { LAYER_EXPORT_FORMATS } from "../export/formats";
import { useBuilderPhone } from "../phone/builder-phone";
import type { LayerDataDownloadPort } from "../use-layer-data-downloads";
import styles from "../LayerList.module.css";

interface Actions {
  layerId: string;
  layerName: string;
  onEditSource: () => void;
  onRename: () => void;
  onDuplicate: () => void;
  onDelete: () => void;
  /** This layer is a sketch's provenance-named owner — deleting it
   * deletes the drawn dataset too, and the confirm names both objects.
   * Copies and other layers keep the ordinary wording. */
  cascade?: boolean;
  /** The dataset the cascade destroys, named in the confirm. */
  cascadeDataset?: string;
  /** The titles of the widgets on this layer, which go with it. */
  widgets?: readonly string[];
  layerDataDownloads: LayerDataDownloadPort;
  /** Why the map takes no change now: the lines that would make one are off
   * and say it. */
  waits?: string | null;
}

/** How many widgets the confirm names before it counts the rest. */
const NAMED = 3;

function widgetsGo(titles: readonly string[]): string {
  if (titles.length === 1) return `This also deletes the widget ${titles[0]}.`;
  const named = titles.length > NAMED + 1 ? [...titles.slice(0, NAMED), `${titles.length - NAMED} more`] : titles;
  return `This also deletes ${titles.length} widgets: ${named.slice(0, -1).join(", ")} and ${named.at(-1)}.`;
}

/**
 * The menu's contents, as their own component so the confirm state lives
 * and dies with the open menu — the kit renders children only while open,
 * so closing and reopening always starts from the plain list.
 */
function Body({
  layerId,
  layerName,
  onEditSource,
  onRename,
  onDuplicate,
  onDelete,
  cascade,
  cascadeDataset,
  widgets = [],
  layerDataDownloads,
  waits = null,
}: Actions) {
  const { asked, ask, cancel, body } = useAskAgain<"duplicate" | "delete">();
  // The three formats fold behind one Export row (field round:
  // three of the menu's eight seats went to variants of one action). The
  // rail they open on is the header export menu's own gesture — Data
  // there, Export data here, the same fold both times.
  const [exportsOpen, setExportsOpen] = useState(false);
  const phone = useBuilderPhone() !== null;
  const why = useId(), off = waits ? { disabled: true, why } : {};

  // Both confirms survive the move from the row into the menu, as menu
  // states rather than inline icon pairs: a destructive action still takes
  // a second, deliberate press.
  if (asked === "delete" && !waits) {
    return (
      <span ref={body} role="none" className={styles.menuBody}>
        {widgets.length > 0 && <span className={styles.menuWords} role="none">{widgetsGo(widgets)}</span>}
        <MenuItem danger onSelect={onDelete}>
          {cascade
            ? `Delete “${layerName}” and ${cascadeDataset ?? "its drawn dataset"}`
            : "Confirm delete"}
        </MenuItem>
        <MenuItem keepOpen onSelect={cancel}>
          Cancel
        </MenuItem>
      </span>
    );
  }
  if (asked === "duplicate" && !waits) {
    return (
      <span ref={body} role="none" className={styles.menuBody}>
        <MenuItem onSelect={onDuplicate}>Create a copy</MenuItem>
        <MenuItem keepOpen onSelect={cancel}>
          Cancel
        </MenuItem>
      </span>
    );
  }
  // The source editor and the export want a wider window than a phone's; the
  // end of the list of layers says so.
  return (
    <span ref={body} role="none" className={styles.menuBody}>
      {waits && <span id={why} className={styles.menuWhy}>{waits}</span>}
      {!phone && <MenuItem onSelect={onEditSource} icon={<CodeIcon />}>
        Edit source
      </MenuItem>}
      <MenuItem {...off} onSelect={onRename} icon={<PencilIcon />}>
        Rename
      </MenuItem>
      <MenuItem {...off} keepOpen onSelect={(row) => ask("duplicate", row)} icon={<CopyIcon />}>
        Duplicate
      </MenuItem>
      {/* A group, not loose rows — the kit's menus expect items, groups or
          separators, and the door and its formats are one thing. */}
      {!phone && <div role="group" aria-label="Export this layer's data">
        <MenuItem
          keepOpen
          expanded={exportsOpen}
          onSelect={() => setExportsOpen((open) => !open)}
          icon={<IconDownload />}
          end={
            <span
              className={styles.menuChevron}
              data-open={exportsOpen || undefined}
              aria-hidden
            >
              <ChevronIcon />
            </span>
          }
        >
          Export data
        </MenuItem>
        {exportsOpen && (
          <div className={styles.exportRail}>
            {LAYER_EXPORT_FORMATS.map((f) => (
              <MenuItem
                key={f.format}
                onSelect={() =>
                  layerDataDownloads.start(layerId, f.format)
                }
                disabled={layerDataDownloads.active(layerId, f.format)}
                description={f.hint}
              >
                {f.label}
              </MenuItem>
            ))}
          </div>
        )}
      </div>}
      <MenuLine />
      <MenuItem {...off} danger keepOpen onSelect={(row) => ask("delete", row)} icon={<TrashIcon />}>
        {cascade ? "Delete layer + dataset…" : "Delete layer"}
      </MenuItem>
    </span>
  );
}

/**
 * A layer row's overflow menu (at field call).
 *
 * The row keeps only what it needs at rest — visibility and zoom-to-layer —
 * and everything else lives behind one door. The feature first shipped six
 * icons revealed over the card's trailing edge on hover; that read worse
 * in the field, and this replaces it. Nothing about a layer
 * row appears or disappears on hover now.
 */
export function LayerRowMenu(props: Actions) {
  return (
    <Menu
      className={styles.menuWrap}
      label={`Layer menu for ${props.layerName}`}
      triggerLabel="Layer menu"
      triggerClassName={styles.iconBtn}
      triggerProps={{ "data-hint": "More actions" }}
      trigger={<MoreIcon />}
      menuClassName={styles.menu}
      // A card starts a drag from any pointer press outside an input or a
      // data-no-dnd subtree; without this the trigger drags the row.
      data-no-dnd
    >
      <Body {...props} />
    </Menu>
  );
}
