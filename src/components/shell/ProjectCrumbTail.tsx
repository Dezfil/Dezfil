"use client";

import { TextInput } from "../ui/Field";
import { useSyncExternalStore } from "react";
import { usePlaceEdit } from "../use-place-edit";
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
  editing,
  value,
  refused = false,
  onValue,
  onStart,
  onCommit,
  onCancel,
}: {
  name: string;
  editing: boolean;
  value: string;
  /** The name was not taken, and stands in the field again. */
  refused?: boolean;
  onValue: (next: string) => void;
  onStart: () => void;
  onCommit: () => void;
  onCancel: () => void;
}) {
  return (
    <span className={styles.crumbTail}>
      <span className={styles.crumbSep}>/</span>
      {editing ? (
        <TextInput
          tier="place"
          className={styles.nameInput}
          value={value}
          autoFocus={!refused}
          aria-invalid={refused || undefined}
          aria-label="Project name"
          onChange={(e) => onValue(e.target.value)}
          onBlur={onCommit}
          onKeyDown={(e) => {
            if (e.key === "Enter") e.currentTarget.blur();
          }}
          onCancel={onCancel}
        />
      ) : (
        <button
          className={styles.name}
          title={`Rename ${name}`}
          onClick={onStart}
        >
          {name}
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
  onRename: (next: string) => Promise<string | null>;
}) {
  const { edit, open, type, close, leave } = usePlaceEdit((text) => onRename(text));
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
    <ProjectCrumbTailView
      name={name}
      editing={edit !== null}
      value={edit?.text ?? name}
      refused={edit?.problem != null}
      onValue={type}
      onStart={() => open(name)}
      onCommit={leave}
      onCancel={close}
    />,
    slot,
  );
}
