import { readApiFailure } from "../api";
import { NETWORK_FAILURE, type EndpointResult } from "../widgets/dashboard-state";
import type { DashboardEndpoints } from "../widgets/use-widget-dashboard";

/** The dashboard's two reads on a published page, by its token. `timeline` is
 * the window the reader moved the docked timeline to, if they did. */
export function publishedEndpoints(
  token: string,
  timeline: { min: string | null; max: string | null } | undefined,
): DashboardEndpoints {
  const base = `/api/published/${encodeURIComponent(token)}`;
  const ask = async <T>(path: string, body: unknown): Promise<EndpointResult<T>> => {
    try {
      const r = await fetch(`${base}/${path}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!r.ok) return { ok: false, error: await readApiFailure(r) };
      return { ok: true, data: (await r.json()) as T };
    } catch {
      return { ok: false, error: NETWORK_FAILURE };
    }
  };
  return {
    values: (selections) => ask("widget-values", { selections, timeline }),
    settle: (layerId, filters) => ask(`render/${layerId}`, { selections: filters }),
  };
}
