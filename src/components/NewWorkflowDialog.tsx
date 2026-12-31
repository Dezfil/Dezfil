"use client";

import { useState } from "react";
import { useOpenPage } from "./auth/open-page";
import { badName, NameField, namingRefusal, type NamingProblem } from "./NameField";
import { NAME_LIMIT, tooLong } from "./name-limit";
import { Button } from "./ui/Button";
import { Dialog } from "./ui/Dialog";
import styles from "./NewWorkflowDialog.module.css";

/**
 * The New-workflow name dialog (creation interaction, kept verbatim),
 * so the Workflows page and a project's home share one surface: a name
 * first (the canvas needs one), then the workflow is created — filed at
 * birth when a project is given (its provisional default) — and the
 * canvas opens on it.
 */


export function NewWorkflowDialog({
  projectId,
  onClose,
}: {
  /** The project the workflow belongs to at birth; null for unfiled. */
  projectId: string | null;
  onClose: () => void;
}) {
  const openPage = useOpenPage();
  const [draftName, setDraftName] = useState("Untitled workflow");
  const [nameProblem, setNameProblem] = useState<NamingProblem | null>(null);
  const [creating, setCreating] = useState(false);

  const create = async () => {
    const name = draftName.trim();
    if (!name) {
      setNameProblem(badName("Give it a name."));
      return;
    }
    const long = tooLong(name, NAME_LIMIT);
    if (long) {
      setNameProblem(badName(long));
      return;
    }
    setCreating(true);
    try {
      const response = await fetch("/api/recipes", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name,
          origin: "workflow",
          ...(projectId !== null ? { projectId } : {}),
        }),
      });
      if (!response.ok) {
        setNameProblem(await namingRefusal(response));
        setCreating(false);
        return;
      }
      const { recipe } = (await response.json()) as { recipe: { id: string } };
      openPage(`/workflows/${recipe.id}`);
    } catch (e) {
      setNameProblem({
        words: e instanceof Error ? e.message : "The workflow couldn't be created.",
        name: false,
      });
      setCreating(false);
    }
  };

  return (
    <Dialog
      label="New workflow"
      onClose={() => {
        if (!creating) onClose();
      }}
      className={styles.dialog}
    >
      <div className={styles.head}>
        <strong>New workflow</strong>
        <small>Name it now; you can rename it on its page.</small>
      </div>
      <NameField
        label="Name"
        autoFocus
        selects
        value={draftName}
        problem={nameProblem}
        limit={NAME_LIMIT}
        disabled={creating}
        onChange={(name) => {
          setDraftName(name);
          setNameProblem(null);
        }}
        onEnter={() => void create()}
      />
      <div className={styles.foot}>
        <Button variant="quiet" onClick={onClose} disabled={creating}>
          Cancel
        </Button>
        <Button variant="primary" onClick={() => void create()} busy={creating}>
          Create
        </Button>
      </div>
    </Dialog>
  );
}
