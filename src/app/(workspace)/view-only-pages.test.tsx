import type { Database } from "better-sqlite3";
import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as metadata from "@/lib/metadata/db";
import { testAccountRequest, testAccountScope } from "@/lib/test-support/accounts";
import { LayerDownloadControlProvider } from "@/components/builder/LayerDownloadControlProvider";
import { MapBuilder } from "@/components/builder/MapBuilder";
import { QueryLimitProvider } from "@/components/builder/QueryLimitProvider";
import { PreviewPageProvider } from "@/components/map-preview/preview-page";
import { MapReader } from "@/components/reader/MapReader";
import { ScreenDefaultsProvider } from "@/components/screen-defaults";
import { MapOpeningProvider } from "@/components/map-opening";
import { WorkflowScreen } from "@/components/WorkflowScreen";
import MapPage from "./maps/[id]/page";
import WorkflowPage from "./workflows/[id]/page";

/**
 * The page decides the presentation once, from the reader's standing on
 * the map or workflow as the reach kernel holds it: a Viewer gets the
 * reader (a map) or the view-only canvas (a workflow), an Editor, the
 * project's owner and the resource's owner the shipped builder and canvas.
 * Nothing in the browser can switch a Viewer's page into an editor.
 *
 * Pat owns project P, where Edd is an editor and Viv a viewer; Pat's map M
 * and workflow W are filed in P, and Viv's own map V is filed there too.
 */

vi.mock("@/components/builder/MapBuilder", () => ({ MapBuilder: () => null }));
vi.mock("@/components/reader/MapReader", () => ({ MapReader: () => null }));
vi.mock("@/components/WorkflowScreen", () => ({ WorkflowScreen: () => null }));
const who = vi.hoisted(() => ({ account: "pat", db: null as unknown }));
vi.mock("next/headers", () => ({
  headers: async () =>
    testAccountRequest(new Request("http://instance.test/maps/M"), who.db as Database, who.account).headers,
}));

let db: Database;
beforeEach(() => {
  db = metadata.open(":memory:");
  who.db = db;
  vi.spyOn(metadata, "metadataDb").mockReturnValue(db);
  for (const id of ["pat", "edd", "viv", "zed"]) testAccountScope(db, id);
  const at = "2026-01-01T00:00:00.000Z";
  db.exec(`INSERT INTO projects (id, name, created_at, updated_at, owner_id) VALUES ('P', 'Survey', '${at}', '${at}', 'pat');
    INSERT INTO project_people VALUES ('P', 'edd', 'editor', '${at}'), ('P', 'viv', 'viewer', '${at}');
    INSERT INTO maps (id, name, created_at, updated_at, owner_id, project_id) VALUES
      ('M', 'Station catchments', '${at}', '${at}', 'pat', 'P'), ('V', 'Viv map', '${at}', '${at}', 'viv', 'P');
    INSERT INTO recipes (id, name, origin, created_at, updated_at, owner_id, project_id)
      VALUES ('W', 'Permit geocoding', 'workflow', '${at}', '${at}', 'pat', 'P');`);
  // Fay's map F and workflow G are filed in P too; Fay is a member, then
  // deactivated, so what she owns is frozen.
  testAccountScope(db, "fay");
  db.exec(`INSERT INTO project_people VALUES ('P', 'fay', 'editor', '${at}');
    INSERT INTO maps (id, name, created_at, updated_at, owner_id, project_id) VALUES ('F', 'Fay map', '${at}', '${at}', 'fay', 'P');
    INSERT INTO recipes (id, name, origin, created_at, updated_at, owner_id, project_id)
      VALUES ('G', 'Fay workflow', 'workflow', '${at}', '${at}', 'fay', 'P');
    UPDATE accounts SET status = 'deactivated' WHERE id = 'fay';`);
});
afterEach(() => { vi.restoreAllMocks(); db.close(); });

async function mapPage(account: string, id = "M", search: { layer?: string } = {}) {
  who.account = account;
  return (await MapPage({ params: Promise.resolve({ id }), searchParams: Promise.resolve(search) })) as ReactElement<Record<string, unknown>>;
}
/** The map screen inside the page's word on how it opens, and, for a builder,
 * what a preview of the map is told. */
function opened(element: ReactElement<Record<string, unknown>>): { framed: unknown; view?: unknown; landed?: unknown; screen: ReactElement<Record<string, unknown>>; preview?: Record<string, unknown> } {
  expect(element.type).toBe(MapOpeningProvider);
  const inner = element.props.children as ReactElement<Record<string, unknown>>;
  if (inner.type !== PreviewPageProvider) return { framed: element.props.framed, screen: inner };
  const { children, ...preview } = inner.props;
  return { framed: element.props.framed, view: element.props.view, landed: element.props.landed, screen: children as ReactElement<Record<string, unknown>>, preview };
}
/** The screen a page opens, inside the providers around it. */
function screenOf(page: ReactElement<Record<string, unknown>>): ReactElement<Record<string, unknown>> {
  type Around = ReactElement<{ children: ReactElement<Record<string, unknown>> }>;
  const outer = page.props.children as Around;
  // The builder is told how long a query may take as well.
  const provider = outer.type === QueryLimitProvider ? outer.props.children as Around : outer;
  expect(provider.type).toBe(ScreenDefaultsProvider);
  return provider.props.children;
}
async function workflowPage(account: string, id = "W") {
  who.account = account;
  return screenOf((await WorkflowPage({ params: Promise.resolve({ id }) })) as ReactElement<Record<string, unknown>>);
}

describe("a map's page", () => {
  it("gives a Viewer the reader", async () => {
    const { screen } = opened(await mapPage("viv"));
    expect(screen.type).toBe(MapReader);
    expect(screen.props.mapId).toBe("M");
  });

  it.each(["pat", "edd"])("gives %s the builder", async (account) => {
    const page = await mapPage(account);
    expect(page.type).toBe(LayerDownloadControlProvider);
    expect(opened(screenOf(page)).screen.type).toBe(MapBuilder);
  });

  // A map opens at its saved view; one still at the instance's starting
  // view has none of its own and opens framed, and a promotion that has just
  // added a layer frames it in the builder.
  it("tells the builder and the reader how the map opens", async () => {
    const framed = async () => [opened(await mapPage("viv")).framed, opened(screenOf(await mapPage("pat"))).framed];
    expect(await framed()).toEqual([false, false]);
    expect(opened(screenOf(await mapPage("pat"))).landed).toBeNull();
    // The browser knows whether that layer was added from it, and the view
    // that the map had then.
    expect(opened(screenOf(await mapPage("pat", "M", { layer: "wells" })))).toMatchObject({ framed: false, landed: "wells" });
    db.exec("UPDATE maps SET view_lng = 0, view_lat = 40, view_zoom = 1.3, view_pitch = 0, view_bearing = 0 WHERE id = 'M'");
    expect(await framed()).toEqual([true, true]);
    expect(opened(screenOf(await mapPage("pat"))).view).toMatchObject({ lng: 0, lat: 40, zoom: 1.3 });
  });

  // What a published page reads as it is served: whether a map still stands
  // where every new one opens, and who runs the instance.
  it("tells the builder's preview what a published page is told, and the reader nothing", async () => {
    vi.stubEnv("DEZFIL_OPERATOR_URL", "https://maps.example/imprint");
    expect(opened(screenOf(await mapPage("pat"))).preview).toEqual({ start: { lng: 0, lat: 40, zoom: 1.3 }, operatorPage: "https://maps.example/imprint" });
    expect(opened(await mapPage("viv")).preview).toBeUndefined();
    vi.unstubAllEnvs();
  });

  it("gives a Viewer the builder on their own map filed in the project", async () => {
    const page = await mapPage("viv", "V");
    expect(page.type).toBe(LayerDownloadControlProvider);
  });

  it("refuses a map the reader cannot reach on the server", async () => {
    await expect(mapPage("zed")).rejects.toThrow("NEXT_HTTP_ERROR_FALLBACK;404");
  });
  it("refuses deleting owners on the page while independent ownership stays readable", async () => {
    db.exec("UPDATE accounts SET status = 'deleting' WHERE id = 'fay'");
    await expect(mapPage("viv", "F")).rejects.toThrow("NEXT_HTTP_ERROR_FALLBACK;404");
    await expect(workflowPage("viv", "G")).rejects.toThrow("NEXT_HTTP_ERROR_FALLBACK;404");
    expect((await mapPage("viv", "V")).type).toBe(LayerDownloadControlProvider);
  });

  // A map whose owner is deactivated is read-only for everyone: an Editor
  // and the project's owner read it rather than get a builder whose every
  // save is refused.
  it.each(["edd", "pat", "viv"])("gives %s the reader on a frozen map", async (account) => {
    const page = await mapPage(account, "F");
    expect(opened(page).screen.type).toBe(MapReader);
  });
});

describe("a workflow's page", () => {
  it("gives a Viewer the view-only canvas", async () => {
    const screen = await workflowPage("viv");
    expect(screen.type).toBe(WorkflowScreen);
    expect(screen.props.viewOnly).toBe(true);
  });

  it.each(["pat", "edd"])("gives %s the shipped canvas", async (account) => {
    const screen = await workflowPage(account);
    expect(screen.type).toBe(WorkflowScreen);
    expect(screen.props.viewOnly).toBe(false);
  });

  it("keeps runs off a Viewer's canvas and on an Editor's", async () => {
    expect((await workflowPage("viv")).props.runs).toBe(false);
    expect((await workflowPage("edd")).props.runs).toBe(true);
  });

  // A frozen workflow's contents are read-only for everyone, but it still
  // runs for whoever may run it.
  it.each([["edd", true], ["pat", true], ["viv", false]] as const)(
    "gives %s the view-only canvas on a frozen workflow, runs %s",
    async (account, runs) => {
      const screen = await workflowPage(account, "G");
      expect(screen.props.viewOnly).toBe(true);
      expect(screen.props.runs).toBe(runs);
    },
  );
});
