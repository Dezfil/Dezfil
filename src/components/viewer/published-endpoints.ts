import { readApiFailure } from "../api";
import { readAgain } from "../read-again";
import { NETWORK_FAILURE, type EndpointResult } from "../widgets/dashboard-state";
import type { DashboardEndpoints } from "../widgets/use-widget-dashboard";
import { asksAs, layerAddress, type ViewAddresses } from "./view-addresses";

/** The dashboard's two reads on a published page, or on a preview of one.
 * `timeline` is the window the reader moved the docked timeline to, if they
 * did. The numbers a published map opens with are a plain read, which the
 * browser, or a cache in front of the instance, may keep and ask about; a
 * preview's are kept nowhere. Under a reader's own choice they are asked for
 * each time, and not again by the page itself. */
export function publishedEndpoints(
  addresses: ViewAddresses,
  timeline: { min: string | null; max: string | null } | undefined,
): DashboardEndpoints {
  const answered = async <T>(asked: Promise<Response>): Promise<EndpointResult<T>> => {
    try {
      const r = await asked;
      if (!r.ok) return { ok: false, error: await readApiFailure(r) };
      return { ok: true, data: (await r.json()) as T };
    } catch {
      return { ok: false, error: NETWORK_FAILURE };
    }
  };
  return {
    values: (selections, signal) => selections.length || timeline
      ? answered(fetch(addresses.numbers, asksAs(addresses, { selections, timeline })))
      // The numbers the map opens with are only read, so the page comes back
      // for them when the server says it has the time, for as long as anybody
      // waits for them.
      : answered(readAgain(addresses.numbers, { ...(addresses.preview && asksAs(addresses, {})), signal })),
    settle: (layerId, filters) => answered(fetch(layerAddress(addresses.drawing, layerId), asksAs(addresses, { selections: filters }))),
  };
}
