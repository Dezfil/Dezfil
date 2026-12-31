import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { MapOverview, TableListing } from "../api";
import type { WorkflowListing } from "../workflow-model";
import { ProjectHomeScreen } from "./ProjectHomeScreen";
import type { HomeWorld, ProjectRecordWire } from "./home-read";
import { SignedIn } from "../sharing/signed-in";
import { BUILT_IN_PICTURE_BASEMAPS } from "@/lib/test-support/basemaps";

/**
 * A shared project's home, as its people see it: one quiet line under the
 * name (the owner's initials, one's role, whose project it is); an Editor
 * keeps Add items and Export, a Viewer has Export; both can Leave. Neither gets
 * renaming (in the head or the header path), the note's edit or the
 * owner's menu items. While the owner is deactivated the page says why
 * nobody can add to it. The owner's home is unchanged.
 */

const home = vi.hoisted(() => ({ record: null as unknown, crumb: "", people: null as unknown, empty: false, bos: false }));
vi.mock("../sharing/use-project-people", async (original) => ({
  ...await original<typeof import("../sharing/use-project-people")>(),
  useProjectPeople: () => new Map(home.people ? [["berlin", home.people]] : []),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }), usePathname: () => "/projects/berlin" }));
vi.mock("../builder/drawer/use-operations", () => ({ useOperations: () => ({ operations: [] }) }));
vi.mock("./use-home-view", () => ({ useHomeView: () => ({ view: "cards", settled: true, setView: vi.fn() }) }));
vi.mock("../AddDataDialog", () => ({ AddDataDialog: () => null }));
vi.mock("../use-upload-queue", () => ({ useUploadQueue: () => ({}) }));
vi.mock("../shell/use-project-name", () => ({ invalidateProjects: vi.fn() }));
vi.mock("../shell/ProjectCrumbTail", () => ({
  ProjectCrumbTail: () => { home.crumb = "renaming"; return null; },
}));
vi.mock("../shell/PlainCrumbTail", () => ({
  PlainCrumbTail: ({ name }: { name: string }) => { home.crumb = `plain:${name}`; return null; },
}));
vi.mock("./home-read", async (original) => ({
  ...await original<typeof import("./home-read")>(),
  useProjectHome: () => ({
    state: {
      status: "ready",
      value: {
        record: home.record as ProjectRecordWire,
        maps: home.empty ? [] : [{ id: "m", name: "Station catchments", projectId: "berlin", layerCount: 1, layerColors: [],
          updatedAt: "2026-09-02T00:00:00Z", publishToken: null, owner: ada, home: "ada" } as unknown as MapOverview,
          ...(home.bos ? [{ id: "bm", name: "Berth occupancy", projectId: "berlin", layerCount: 1, layerColors: [], updatedAt: "2026-09-02T00:00:00Z", publishToken: null, owner: bo, home: "bo" } as unknown as MapOverview] : [])],
        workflows: home.bos ? [ada, bo].map((owner) => ({ id: `w-${owner.sqlName}`, name: `Flow of ${owner.sqlName}`, origin: "workflow", projectId: "berlin", steps: [],
          updatedAt: "2026-09-02T00:00:00Z", summary: { status: "never_run", count: 0, nodes: 1, sources: 0, liveOutputs: 0 }, owner, home: owner.sqlName }) as unknown as WorkflowListing) : [],
        tables: home.bos ? [ada, bo].map((owner) => ({ id: `t-${owner.sqlName}`, name: `Data of ${owner.sqlName}`, qualifiedName: "x", geometryColumn: "geom", geometryType: "POINT",
          rowCount: 10, sizeBytes: 100, projectIds: ["berlin", "gone"], source: "upload", importedAt: null, updatedAt: "2026-09-02T00:00:00Z", owner }) as unknown as TableListing) : [],
        names: new Map(), lastRuns: new Map(),
      } satisfies HomeWorld,
    },
    retry: vi.fn(), refresh: vi.fn(), confirmMembership: vi.fn(), beginAction: vi.fn(), ownsAction: vi.fn(),
    beginSave: vi.fn(), ownsSave: vi.fn(), acceptSave: vi.fn(),
  }),
}));

const ada = { name: "Ada Okafor", sqlName: "ada" }, bo = { name: "Bo Lindqvist", sqlName: "bo" };
const record = (role: "owner" | "editor" | "viewer", ownerDeactivated: boolean): ProjectRecordWire => ({
  id: "berlin", name: "Berlin housing study", note: "Where rent pressure meets the tram.",
  createdAt: "2026-09-01T00:00:00Z", updatedAt: "2026-09-02T00:00:00Z", role, owner: ada, ownerDeactivated,
});
/** `files`: whether the reader may file into the project now, as the page
 * asks the server: an owner or an Editor of a project whose owner is active. */
const render = (role: "owner" | "editor" | "viewer", files = role !== "viewer", ownerDeactivated = false) => {
  home.record = record(role, ownerDeactivated);
  home.crumb = "";
  return renderToStaticMarkup(
    <SignedIn account={{ name: "Bo Lindqvist", sqlName: "bo" }}>
      <ProjectHomeScreen pictureBasemaps={BUILT_IN_PICTURE_BASEMAPS} id="berlin" files={files} />
    </SignedIn>,
  );
};

describe("a shared project's home", () => {
  it("gives an Editor the role line, Add items and Export, and nothing of the owner's", () => {
    const html = render("editor");
    expect(html).toContain('data-role-line="editor"');
    expect(html).toContain("Ada Okafor’s project");
    expect(html).toContain("Add items");
    expect(html).toContain("Export project");
    expect(html).toContain('aria-label="More"');
    expect(html).not.toContain(">Edit<");
    expect(html).toContain("Where rent pressure meets the tram.");
    expect(home.crumb).toBe("plain:Berlin housing study");
  });

  it("marks Ada's map in the project's sections with her initials", () => {
    const html = render("editor");
    expect(html).toContain('data-owner-pill="ada"');
    expect(html).toContain('data-hint="Shared by Ada Okafor"');
  });

  it("offers to take anything out to the project's owner, and to the others what is their own", () => {
    home.bos = true;
    const offered = (role: "owner" | "editor" | "viewer") => [...render(role).matchAll(/aria-label="(Take out of [^"]*)"/g)].map((m) => m[1]);
    const its = (names: string[]) => names.map((name) => `Take out of the project: ${name}`);
    expect(offered("owner")).toEqual(its(["Station catchments", "Berth occupancy", "Flow of ada", "Flow of bo", "Data of ada", "Data of bo"]));
    // A Viewer who was an Editor still owns what they put here.
    for (const role of ["editor", "viewer"] as const) expect(offered(role)).toEqual(its(["Berth occupancy", "Flow of bo", "Data of bo"]));
    home.bos = false;
  });

  it("gives a Viewer Export and the Leave menu", () => {
    const html = render("viewer");
    expect(html).toContain('data-role-line="viewer"');
    expect(html).toContain("<b>Viewer</b>");
    expect(html).toContain("Export project");
    expect(html).not.toContain("Add items");
    expect(html).toContain('aria-label="More"');
    expect(html).not.toContain(">Edit<");
    expect(home.crumb).toBe("plain:Berlin housing study");
  });

  it("offers an Editor no Add items while the project's owner is deactivated", () => {
    // Whether the page was served before that or after.
    for (const files of [false, true]) {
      const html = render("editor", files, true);
      expect(html).toContain('data-role-line="editor"');
      expect(html).toContain("Export project");
      expect(html).not.toContain("Add items");
    }
  });

  it("says under the facts why nobody can add to a project whose owner is deactivated, and what the reader still can", () => {
    const note = (html: string) => /data-project-read-only[^>]*>(.*?)<\/p>/.exec(html)?.[1].replace(/<[^>]+>/g, "");
    const nobody = "Read-only for now. Ada Okafor’s account is deactivated, so nobody can change their maps and workflows or add to this project.";
    expect(note(render("editor", false, true))).toBe(`${nobody} You can still open the maps and run the workflows.`);
    expect(note(render("viewer", false, true))).toBe(`${nobody} You can still open the maps.`);
    for (const role of ["owner", "editor", "viewer"] as const) expect(note(render(role))).toBeUndefined();
    const html = render("viewer", false, true);
    expect(html.indexOf("data-facts")).toBeLessThan(html.indexOf("data-project-read-only"));
  });

  it("offers nothing to add to an empty project while its owner is deactivated", () => {
    home.empty = true;
    const open = render("editor");
    const frozen = render("editor", false, true);
    home.empty = false;
    expect(open).toContain("data-recent");
    expect(frozen).not.toContain("data-recent");
    expect(frozen).toContain("This project is empty");
    // The note above says why; nobody adds anything now.
    expect(frozen).not.toContain("show up here");
  });

  it("tells a Viewer of an empty project who fills it, and offers nothing", () => {
    home.empty = true;
    const html = render("viewer");
    home.empty = false;
    const plate = html.slice(html.indexOf("data-empty-plate"));
    expect(plate).toContain("This project is empty");
    expect(plate).toContain("Maps, workflows and data show up here when Ada Okafor or an Editor adds them.");
    expect(plate).not.toContain("<button");
    expect(html).not.toContain("data-recent");
  });

  it("gives the owner the Share action beside Add items and Export project", () => {
    const html = render("owner");
    expect(html).toContain("data-share-action");
    expect(html.indexOf("Export project")).toBeLessThan(html.indexOf("data-share-action"));
  });

  it("gives the owner the members line under the name: who it is shared with", () => {
    home.people = [
      { name: "Ada Okafor", sqlName: "ada", role: "owner", deactivated: false },
      { name: "Bo Lindqvist", sqlName: "bo", role: "editor", deactivated: false },
      { name: "Cy Marsh", sqlName: "cy", role: "viewer", deactivated: true },
    ];
    const html = render("owner");
    expect(html).toContain('data-members-line="shared"');
    expect(html).toContain("Shared with Bo and Cy");
    home.people = null;
  });

  it("says Only you · Share on a project shared with nobody", () => {
    home.people = [{ name: "Ada Okafor", sqlName: "ada", role: "owner", deactivated: false }];
    const html = render("owner");
    expect(html).toContain('data-members-line="none"');
    expect(html).toMatch(/Only you.*·.*Share/);
    home.people = null;
  });

  it.each(["editor", "viewer"] as const)("gives a%s neither Share nor the members line", (role) => {
    home.people = [{ name: "Ada Okafor", sqlName: "ada", role: "owner", deactivated: false }];
    const html = render(role);
    expect(html).not.toContain("data-share-action");
    expect(html).toContain('aria-label="More"');
    expect(html).not.toContain("data-members-line");
    home.people = null;
  });

  it("leaves the owner's home as it was", () => {
    const html = render("owner");
    expect(html).not.toContain("data-role-line");
    expect(html).toContain("Add items");
    expect(html).toContain(">Edit<");
    expect(html).toContain('aria-label="More"');
    expect(home.crumb).toBe("renaming");
  });
});
