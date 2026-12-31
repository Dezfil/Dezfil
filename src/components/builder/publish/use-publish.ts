"use client";

import { isUntitled } from "@/lib/map-name";
import type { MapWithLayers } from "@/lib/metadata/maps";
import { readApiFailure } from "../../api";
import { useEditorRequest, useRefusalWords } from "../../document-editor-context";
import type { Draft } from "./draft-choices";
import { answerLost, NOT_KNOWN, NOT_PUBLISHED, readStanding } from "./publish-ends";

/**
 * Publishes a draft with what was chosen for its readers, under a name first
 * where it has none. How it stands is told to the draft and not to the panel,
 * which may be closed by the time of the answer. Answers with the link's
 * token once the server has given it.
 */
export function usePublish(map: MapWithLayers, { choices, publishing, tell, ended }: Draft, onChange: () => void) {
  const request = useEditorRequest(), words = useRefusalWords();
  const send = async (path: string, method: string, body: unknown): Promise<{ answer: Response } | { refused: string } | "lost"> => {
    const response = await request(path, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
    if (!response) return "lost";
    if (response.ok) return { answer: response };
    const { message, unread } = await readApiFailure(response);
    return answerLost(response.status, unread) ? "lost" : { refused: message };
  };

  return async (typed: string): Promise<string | null> => {
    if (publishing) return null;
    tell({ publishing: true, note: null });
    // Whether the server may hold another map than the page.
    let changed = false;
    try {
      const name = typed.trim();
      if (isUntitled(map.name) && name && name !== map.name) {
        const renamed = await send(`/api/maps/${map.id}`, "PATCH", { name });
        changed = renamed === "lost" || "answer" in renamed;
        if (renamed === "lost" || "refused" in renamed) {
          // Nothing was asked to be published yet, whatever became of the name.
          tell({ note: renamed === "lost" ? NOT_PUBLISHED : words(renamed.refused) });
          return null;
        }
      }
      const sent = await send(`/api/maps/${map.id}/publish`, "POST", choices);
      if (sent === "lost") {
        const standing = await readStanding(map.id, () => tell({ note: NOT_KNOWN }), ended());
        if (standing === null) return null;
        changed = true;
        tell({ note: standing === "published" ? null : standing === "draft" ? NOT_PUBLISHED : standing.refused });
        return null;
      }
      if ("refused" in sent) {
        tell({ note: words(sent.refused) });
        return null;
      }
      changed = true;
      return ((await sent.answer.json().catch(() => null)) as { token?: string } | null)?.token ?? null;
    } finally {
      tell({ publishing: false });
      if (changed) onChange();
    }
  };
}
