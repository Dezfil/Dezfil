"use client";

import { IconDownload, IconFolderPlus } from "../gallery-icons";
import { Button } from "../ui/Button";
import { PencilIcon, PeopleIcon, TrashIcon } from "../ui/icons";
import { Menu, MenuItem, MenuLine } from "../ui/Menu";
import { useNarrowWindow } from "../use-narrow-window";
import { NewInProject, NewRows, type MakeInProject } from "./NewInProject";
import styles from "./ProjectHome.module.css";

/**
 * What one can do with a project, at the right of its name; on a phone, in one
 * row under it. There Export project stands in the menu, which is drawn from
 * what it holds: a row that is only out of sight would still be a stop for the
 * arrow keys.
 */
export function ProjectHeadActs({ owns, files, exports, make, onAdd, onExport, onShare, onRename, onDelete, onLeave }: {
  /** The reader is the owner; anybody else can only leave. */
  owns: boolean;
  /** Whether the reader may file into the project now. */
  files: boolean;
  /** Whether there is anything to export. */
  exports: boolean;
  /** Makes something new in the project: a menu beside Add items, and on a
   * narrow window rows of the one that is there. */
  make?: MakeInProject | null;
  onAdd: () => void;
  onExport: () => void;
  onShare: () => void;
  onRename: () => void;
  onDelete: () => void;
  onLeave: () => void;
}) {
  const narrow = useNarrowWindow();
  // Every row of a menu has an icon, or none has: Leave has none.
  const exportRow = exports && narrow && (
    <MenuItem onSelect={onExport} icon={owns ? <IconDownload /> : undefined}>Export project</MenuItem>
  );
  const newRows = make && narrow && <><NewRows {...make} icons={owns} /><MenuLine /></>;
  return (
    <div className={styles.headActs} data-head-acts>
      {files && (
        <Button size="chrome" onClick={onAdd}>
          <IconFolderPlus /> Add items
        </Button>
      )}
      {make && !narrow && <NewInProject {...make} />}
      {exports && !narrow && (
        <Button size="chrome" onClick={onExport}>
          <IconDownload /> Export project
        </Button>
      )}
      {owns && (
        <Button size="chrome" onClick={onShare} data-share-action>
          <PeopleIcon /> Share
        </Button>
      )}
      <Menu
        label="Project actions"
        triggerLabel="More"
        trigger="⋯"
        className={styles.menuWrap}
        triggerClassName={styles.menuTrigger}
        menuClassName={styles.menu}
      >
        {owns ? (
          <>
            {newRows}
            <MenuItem onSelect={onRename} icon={<PencilIcon />}>Rename</MenuItem>
            {exportRow}
            <MenuLine />
            <MenuItem danger onSelect={onDelete} icon={<TrashIcon />}>Delete project</MenuItem>
          </>
        ) : (
          <>
            {newRows}
            {exportRow}
            {exportRow && <MenuLine />}
            <MenuItem danger onSelect={onLeave}>Leave project</MenuItem>
          </>
        )}
      </Menu>
    </div>
  );
}
