"use client";

import { NAME_LIMIT } from "../name-limit";
import { PlaceName } from "../PlaceName";
import { useSyncExternalStore } from "react";
import { usePlaceEdit, type NotTaken, type PlaceEdit } from "../use-place-edit";
import { createPortal } from "react-dom";
import styles from "@/components/builder/MapBuilder.module.css";

const subscribeNever = () => () => {};

/**
 * The project page's header state (6): `Projects / <project name>`, the
 * name bold and renaming on click — the builder's own tail idiom,
 * reused. Delivered here at its component boundary; mounts it on the
 * real project route.
 */

/** The tail's presentation, exported for the boundary proof. */
export function ProjectCrumbTailView({
  name,
  renaming,
}: {
  name: string;
  renaming: PlaceEdit;
}) {
  const shown = renaming.shown(name);
  return (
    <span className={styles.crumbTail}>
      <span className={styles.crumbSep} data-path-stroke="">/</span>
      {renaming.edit ? (
        <PlaceName label="Project name" edit={renaming} className={styles.nameInput} />
      ) : (
        <button
          className={styles.name}
          title={`Rename ${shown}`}
          onClick={() => renaming.open(name)}
        >
          {shown}
        </button>
      )}
    </span>
  );
}

export function ProjectCrumbTail({
  projectId,
  name,
  onRename,
}: {
  projectId: string;
  name: string;
  /** Answers with why the name was not taken, or null. */
  onRename: (next: string, of: string, from: string) => Promise<NotTaken | null>;
}) {
  const renaming = usePlaceEdit(onRename, NAME_LIMIT);
  void projectId;
  // The project page's path, and so its title, is the home's own: it
  // names the project for every reader, not only the one who renames it.
  const mounted = useSyncExternalStore(
    subscribeNever,
    () => true,
    () => false,
  );
  if (!mounted) return null;
  const slot = document.getElementById("header-crumb-slot");
  if (!slot) return null;

  return createPortal(
    <ProjectCrumbTailView name={name} renaming={renaming} />,
    slot,
  );
}
