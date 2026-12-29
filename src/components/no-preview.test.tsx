import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { MapOverview } from "./api";
import { MapsScreen } from "./MapsScreen";
import { HomeSections } from "./projects/HomeSections";
import { ProjectPicture } from "./projects/ProjectPicture";
import { RecentRow } from "./projects/RecentList";
import { recentItems } from "./projects/recent-model";
import { SignedIn } from "./sharing/signed-in";
import { BUILT_IN_PICTURE_BASEMAPS } from "@/lib/test-support/basemaps";

/**
 * A map without a picture, wherever one stands: a card has room to say "No
 * preview" beside the map sign, a row and a tile hold the sign alone.
 */

const page = vi.hoisted(() => ({ view: "grid", world: null as unknown }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }) }));
vi.mock("@/components/theme", () => ({ useTheme: () => ({ theme: "light" }) }));
vi.mock("./use-view-prefs", async (original) => ({
  ...(await original<typeof import("./use-view-prefs")>()),
  useViewPrefs: () => ({ view: page.view, sort: "edited", settled: true, setView: vi.fn(), setSort: vi.fn() }),
}));
vi.mock("./scope/use-scope", () => ({ useProjectScope: () => ({ scope: { kind: "all" }, setScope: vi.fn() }) }));
vi.mock("./scope/use-scope-world", () => ({
  useScopeWorld: () => ({ state: { status: "ready", value: page.world }, known: page.world, retry: vi.fn(), mutate: vi.fn(), refresh: vi.fn() }),
}));

const bo = { name: "Bo Lindqvist", sqlName: "bo" };
const AT = "2026-10-02T14:00:00Z";
const map = {
  id: "m", name: "Depot", owner: bo, home: "bo", projectId: "p", layerCount: 2, layerColors: [], published: false, publishToken: null,
  updatedAt: AT, createdAt: AT, lastChangedAt: AT, lastChangedBy: bo, pictureState: "current", pictureVersion: null, hasThumbnail: false,
} as unknown as MapOverview;
const [recent] = recentItems({ maps: [map], workflows: [], tables: [], names: new Map([["p", "Port"]]), me: "bo", ties: "total" });
const maps = (view: string) => {
  page.view = view;
  page.world = { projects: [{ id: "p", name: "Port" }], all: [map], scoped: [map] };
  return <MapsScreen pictureBasemaps={BUILT_IN_PICTURE_BASEMAPS} />;
};
const project = (view: "cards" | "list") => (
  <HomeSections pictureBasemaps={BUILT_IN_PICTURE_BASEMAPS} projectId="p" maps={[map]} workflows={[]} tables={[]} names={new Map()}
    lastRuns={new Map()} view={view} groupOf={() => null} />
);
const tiles = (size: "card" | "row") => <ProjectPicture items={[{ kind: "map", map }]} size={size} groupOf={() => null} />;

describe("a map without a picture", () => {
  it.each([
    ["a card of the Maps page", () => maps("grid"), "words"],
    ["a card of a project's page", () => project("cards"), "words"],
    ["the Maps page's list view", () => maps("list"), "sign"],
    ["a project's list view", () => project("list"), "sign"],
    ["a recent row", () => <RecentRow item={recent} groupOf={() => null} form={{ kind: "opening" }} />, "sign"],
    ["a tile of a project's card", () => tiles("card"), "sign"],
    ["a tile of a project's row", () => tiles("row"), "sign"],
  ] as const)("says so in %s", (_where, draw, says) => {
    const html = renderToStaticMarkup(<SignedIn account={bo}>{draw()}</SignedIn>);
    expect(html.match(/data-no-picture="(\w+)"/g)).toEqual([`data-no-picture="${says}"`]);
    expect(html.includes("No preview")).toBe(says === "words");
  });
});
