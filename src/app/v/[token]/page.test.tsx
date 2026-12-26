import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { accountScope } from "@/lib/auth/scope";
import { createMap, updateMap } from "@/lib/map-service";
import { documentFacts } from "@/lib/metadata/document-facts";
import * as metadata from "@/lib/metadata/db";
import type { Viewport } from "@/lib/metadata/maps";
import { publishMap, unpublishMap } from "@/lib/publish/publication-state";
import { writeStoredSettings } from "@/lib/settings/store";
import { instanceSettingsFixture } from "../../../../test-support/instance-settings";
import PublishedPage, * as page from "./page";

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
  const served = await PublishedPage(at(token, embed)) as ReactElement<{ children: ReactElement<{ framed: boolean }> }>;
  return served.props.children.props.framed;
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

describe("the way to whoever runs the instance", () => {
  const led = async (token: string, embed?: string) =>
    ((await PublishedPage(at(token, embed))) as ReactElement<{ children: ReactElement<{ operatorPage: string | null }> }>).props.children.props.operatorPage;
  afterEach(() => { vi.unstubAllEnvs(); });

  it.each([undefined, "1"])("goes with every published map while the instance names a page (embed: %s)", async (embed) => {
    const { token } = publish("Harbour");
    vi.stubEnv("DEZFIL_OPERATOR_URL", undefined);
    expect(await led(token, embed)).toBeNull();
    vi.stubEnv("DEZFIL_OPERATOR_URL", "https://maps.example/imprint");
    expect(await led(token, embed)).toBe("https://maps.example/imprint");
    vi.stubEnv("DEZFIL_OPERATOR_URL", "http://maps.example/imprint");
    expect(await led(token, embed)).toBeNull();
  });
});

describe("the browser tab of a published link", () => {
  const facts = (token: string, embed?: string) => page.generateMetadata(at(token, embed));

  it.each([undefined, "1"])("says the map's name (embed: %s)", async (embed) => {
    expect(await facts(publish("Forty years of earthquakes").token, embed)).toEqual({ title: "Forty years of earthquakes · Dezfil" });
  });

  it("says nothing of its own where there is no published map, so it stays the root's", async () => {
    const { id, token } = publish("Taken down");
    unpublishMap(accountScope(f.context), id, revision(id));
    for (const gone of [token, "never-issued-token"]) expect(await facts(gone)).toEqual({});
  });

  it("looks nothing up while public access is paused", async () => {
    const { token } = publish("Paused");
    vi.stubEnv("DEZFIL_PAUSE_PUBLIC_ACCESS", "1");
    const reads = vi.mocked(metadata.metadataDb).mock.calls.length;
    expect(await facts(token)).toEqual({});
    expect(vi.mocked(metadata.metadataDb).mock.calls.length).toBe(reads);
  });
});
