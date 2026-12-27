import { readApiFailure } from "../api";
import { readAgain } from "../read-again";
import { NETWORK_FAILURE, type EndpointResult } from "../widgets/dashboard-state";
import type { DashboardEndpoints } from "../widgets/use-widget-dashboard";

/** The dashboard's two reads on a published page, by its token. `timeline` is
 * the window the reader moved the docked timeline to, if they did. The numbers
 * the map opens with are a plain read, which the browser, or a cache in front
 * of the instance, may keep and ask about; under a reader's own choice they
 * are asked for each time, and not again by the page itself. */
export function publishedEndpoints(
  token: string,
  timeline: { min: string | null; max: string | null } | undefined,
): DashboardEndpoints {
  const base = `/api/published/${encodeURIComponent(token)}`;
  const read = async <T>(path: string, init?: RequestInit, signal?: AbortSignal): Promise<EndpointResult<T>> => {
    try {
      // The numbers the map opens with are only read, so the page comes back
      // for them when the server says it has the time, for as long as anybody
      // waits for them.
      const r = await (init ? fetch(`${base}/${path}`, init) : readAgain(`${base}/${path}`, { signal }));
      if (!r.ok) return { ok: false, error: await readApiFailure(r) };
      return { ok: true, data: (await r.json()) as T };
    } catch {
      return { ok: false, error: NETWORK_FAILURE };
    }
  };
  const ask = <T>(path: string, body: unknown) => read<T>(path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  return {
    values: (selections, signal) => selections.length || timeline
      ? ask("widget-values", { selections, timeline })
      : read("widget-values", undefined, signal),
    settle: (layerId, filters) => ask(`render/${layerId}`, { selections: filters }),
  };
}
