import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { accountScope } from "@/lib/auth/scope";
import { createMap, updateMap } from "@/lib/map-service";
import { documentFacts } from "@/lib/metadata/document-facts";
import type { Viewport } from "@/lib/metadata/maps";
import { publishMap } from "@/lib/publish/publication-state";
import { writeStoredSettings } from "@/lib/settings/store";
import { instanceSettingsFixture } from "../../../../test-support/instance-settings";
import PublishedPage from "./page";

/** What the page of a published link decides as it is served. */

vi.mock("@/components/viewer/PublishedView", () => ({ PublishedView: () => null }));

let f: ReturnType<typeof instanceSettingsFixture>;
beforeEach(() => { f = instanceSettingsFixture(); });
afterEach(() => { f.close(); });

const revision = (id: string) => ({ expectedRevision: documentFacts({ kind: "map", id }).editRevision });
function publish(name: string, viewport?: Viewport) {
  const scope = accountScope(f.context), { id } = createMap(scope, name);
  if (viewport) updateMap(scope, id, { viewport }, revision(id));
  return { id, token: publishMap(scope, id, {}, revision(id)).token };
}
const at = (token: string, embed?: string) => ({ params: Promise.resolve({ token }), searchParams: Promise.resolve({ embed }) });
async function framed(token: string, embed?: string) {
  const page = await PublishedPage(at(token, embed)) as ReactElement<{ children: ReactElement<{ framed: boolean }> }>;
  return page.props.children.props.framed;
}

describe("where a published map opens", () => {
  it.each([undefined, "1"])("is framed to its data only while it has no view of its own (embed: %s)", async (embed) => {
    expect(await framed(publish("Untouched").token, embed)).toBe(true);
    expect(await framed(publish("Framed", { lng: 139.7, lat: 35.7, zoom: 5 }).token, embed)).toBe(false);
  });

  it("is told by the starting view an administrator chose", async () => {
    writeStoredSettings({ "newMap.latitude": -33.8688, "newMap.longitude": 151.2093, "newMap.zoom": 9.75 }, f.db);
    expect(await framed(publish("Untouched").token)).toBe(true);
  });
});
