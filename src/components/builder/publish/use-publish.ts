"use client";

import type { MapWithLayers } from "@/lib/metadata/maps";
import { readApiFailure } from "../../api";
import { useEditorRequest, useRefusalWords } from "../../document-editor-context";
import { serverUnreachable } from "../../failure-copy";
import type { Draft } from "./draft-choices";
import { answerLost, NOT_KNOWN, NOT_PUBLISHED, readStanding } from "./publish-ends";
import { SETTINGS_CHANGED } from "./saved-choices";

/**
 * Publishes a draft with what was chosen for its readers, under the name that
 * was typed for it; and gives it that name alone. Where a choice is not
 * stored, or is another by now than the panel showed, the map is not
 * published and the panel says why. How it stands is told to the
 * draft and not to the panel, which may be closed by the time of the answer.
 * Publishing answers with the link's token once the server has given it.
 */
export function usePublish(map: MapWithLayers, { stated, outdated, publishing, tell, ended }: Draft, onChange: () => void) {
  const request = useEditorRequest(), words = useRefusalWords();
  const send = async (path: string, method: string, body: unknown): Promise<{ answer: Response } | { refused: string; code: string } | "lost"> => {
    const response = await request(path, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
    if (!response) return "lost";
    if (response.ok) return { answer: response };
    const { message, code, unread } = await readApiFailure(response);
    return answerLost(response.status, unread) ? "lost" : { refused: message, code };
  };
  /** An emptied field keeps the name the map has. */
  const rename = async (typed: string) => {
    const name = typed.trim();
    return !name || name === map.name ? "as it is" : send(`/api/maps/${map.id}`, "PATCH", { name });
  };

  const keepName = async (typed: string): Promise<void> => {
    if (publishing) return;
    tell({ note: null });
    const renamed = await rename(typed);
    if (renamed === "as it is") return;
    if (renamed === "lost" || "refused" in renamed) tell({ note: renamed === "lost" ? serverUnreachable("name the map") : words(renamed.refused) });
    // The server may hold the name where only its answer was lost.
    if (renamed === "lost" || "answer" in renamed) onChange();
  };

  const publish = async (typed: string): Promise<string | null> => {
    if (publishing) return null;
    tell({ publishing: true, note: null });
    // Whether the server may hold another map than the page.
    let changed = false;
    try {
      const renamed = await rename(typed);
      changed = renamed === "lost" || (renamed !== "as it is" && "answer" in renamed);
      if (renamed === "lost" || (renamed !== "as it is" && "refused" in renamed)) {
        // Nothing was asked to be published yet, whatever became of the name.
        tell({ note: renamed === "lost" ? NOT_PUBLISHED : words(renamed.refused) });
        return null;
      }
      const choices = await stated();
      // Published elsewhere meanwhile: the page takes the map as it is, with
      // its link, and nothing is sent.
      if (choices === "published") { changed = true; return null; }
      if ("why" in choices) {
        tell({ note: choices.published ? choices.why : `The map is not published. ${choices.why}` });
        return null;
      }
      const sent = await send(`/api/maps/${map.id}/publish`, "POST", choices.states);
      if (sent === "lost") {
        const standing = await readStanding(map.id, () => tell({ note: NOT_KNOWN }), ended());
        if (standing === null) return null;
        changed = true;
        tell({ note: standing === "published" ? null : standing === "draft" ? NOT_PUBLISHED : standing.refused });
        return null;
      }
      if ("refused" in sent) {
        const instead = sent.code === SETTINGS_CHANGED ? await outdated() : null;
        changed ||= instead === "published";
        if (instead !== "published") tell({ note: instead ? `The map is not published. ${instead.why}` : words(sent.refused) });
        return null;
      }
      changed = true;
      return ((await sent.answer.json().catch(() => null)) as { token?: string } | null)?.token ?? null;
    } finally {
      tell({ publishing: false });
      if (changed) onChange();
    }
  };
  return { publish, keepName };
}
