import { readApiFailure } from "../api";
import { readAgain } from "../read-again";
import { failureKind } from "../read-failure";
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
      if (!r.ok) {
        const failure = await readApiFailure(r);
        // Without the app's own words there is the status: busy, too slow, or neither.
        return { ok: false, error: failure.unread ? { ...failure, code: failureKind({ status: r.status, code: null, words: null }) } : failure };
      }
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
