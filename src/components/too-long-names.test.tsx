import { execFileSync } from "node:child_process";
import { useState, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CUSTOM_NAME_MAX } from "@/lib/basemap-custom";
import { PROJECT_NAME_MAX } from "@/lib/metadata/projects";
import { RECIPE_NAME_MAX } from "@/lib/operations/recipe-api";
import type { Account } from "@/lib/metadata/accounts";
import { CustomBasemapSection } from "./builder/CustomBasemapSection";
import { emptyDraft, nextDraft, draftValid, type Draft } from "./builder/widget-editor/draft";
import { WidgetDraftEditor } from "./builder/widget-editor/WidgetDraftEditor";
import { NAME_LIMIT } from "./name-limit";
import { NewWorkflowDialog } from "./NewWorkflowDialog";
import { AccountCard } from "./settings/AccountCard";
import { ProjectCrumbTail } from "./shell/ProjectCrumbTail";
import { HostElement } from "./testing/dom-host";
import { mountForm } from "./testing/field-host";
import { InviteUserRow } from "./users/InviteUserRow";
import { CrumbName } from "./WorkflowScreen";

/**
 * A name that is too long stays in its field, whole, with the limit under
 * it, and nothing is sent until it is shorter. `sent` holds what the place
 * would save.
 */
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {} }), usePathname: () => "/" }));

let page: ReturnType<typeof mountForm>;
let sent: unknown[];
const long = (limit: number) => "Straßenbäume ".repeat(20).slice(0, limit + 9).trimEnd().padEnd(limit + 9, "x");
const field = (name: string) => {
  const found = page.all("input").find((each) => each.getAttribute("aria-label") === name) ??
    page.all("label").find((label) => label.textContent.startsWith(name))?.descendants().find((each) => each.tagName === "INPUT") ??
    page.document.querySelector(`[id="${page.all("label").find((label) => label.textContent.startsWith(name))?.getAttribute("for")}"]`);
  if (!found) throw new Error(`no field is called ${name}`);
  return found;
};

const measured = HostElement.prototype as unknown as { getBoundingClientRect?: () => object };
beforeEach(() => {
  page = mountForm();
  measured.getBoundingClientRect = () => ({ left: 40, bottom: 30 });
  sent = [];
  vi.stubGlobal("fetch", vi.fn(async (_url: string, init?: RequestInit) => {
    if (init?.body) sent.push(JSON.parse(String(init.body)));
    return Response.json({ recipe: { id: "w" }, account: { name: "Ada" }, passwordMin: 12 });
  }));
  const slot = page.document.createElement("div");
  slot.setAttribute("id", "header-crumb-slot");
  page.document.body.appendChild(slot);
});
afterEach(() => { page.unmount(); delete measured.getBoundingClientRect; vi.unstubAllGlobals(); });

describe("a name edited in its place", () => {
  it.each([
    ["a workflow", "Workflow name", (save: (name: string) => void) => <CrumbName name="Ferries" onRename={save} />],
    ["a project", "Project name", (save: (name: string) => void) => <ProjectCrumbTail projectId="p" name="Ferries" onRename={async (name) => { save(name); return null; }} />],
  ])("of %s stays with the limit until it is shorter", async (_what, name, node) => {
    await page.render(node((value) => { sent.push(value); }));
    await page.press(page.button("Ferries"));
    const typed = long(NAME_LIMIT);
    await page.typeIn(field(name), typed);
    expect([field(name).value, page.wrong(field(name))]).toEqual([typed, "At most 120 characters."]);
    // Enter keeps the field and the focus; leaving it keeps the name.
    await page.pressKey("Enter");
    expect(page.document.activeElement).toBe(field(name));
    await page.leave(field(name), page.document.body);
    await page.settle();
    expect([field(name).value, page.wrong(field(name)), sent]).toEqual([typed, "At most 120 characters.", []]);

    const short = typed.slice(0, NAME_LIMIT).trimEnd();
    await page.typeIn(field(name), short);
    expect(page.wrong(field(name))).toBeNull();
    await page.leave(field(name), page.document.body);
    await page.settle();
    expect(sent).toEqual([short]);
  });

  it("goes with Escape, and the old one is there again", async () => {
    await page.render(<CrumbName name="Ferries" onRename={(value) => { sent.push(value); }} />);
    await page.press(page.button("Ferries"));
    await page.typeIn(field("Workflow name"), long(NAME_LIMIT));
    expect(await page.pressKey("Escape")).toBe(true);
    expect([page.button("Ferries").textContent, page.main.textContent, sent]).toEqual(["Ferries", "/Ferries", []]);
  });
});

describe("a name in a form", () => {
  function Title() {
    const [draft, setDraft] = useState<Draft>(() => nextDraft(emptyDraft(), { type: "note", note: "Hello" }, "a"));
    return <WidgetDraftEditor draft={draft} valid={draftValid(draft)} layers={[]} categoryFields={[]} numericFields={[]} fieldsKnown onCancel={() => {}}
      save={() => { sent.push(draft.title); }} patchDraft={(patch) => setDraft((d) => nextDraft(d, patch, "a"))} />;
  }
  const ADA = { id: "ada", name: "Ada", email: "ada@example.test", sqlName: "ada" } as Account;
  const submit = (label: string) => async () => { page.one(`form[aria-label="${label}"]`); await page.props(page.one("form")).onSubmit?.({ preventDefault() {} }); };
  const press = (words: string) => () => page.press(page.button(words));

  it.each<[string, string, number, ReactNode, () => unknown]>([
    ["a new workflow", "Name", 120, <NewWorkflowDialog key="w" projectId={null} onClose={() => {}} />, press("Create")],
    ["a new account", "Name", 80, <InviteUserRow key="i" onCreated={() => {}} onCancel={() => {}} onReactivate={async () => {}} />, submit("Invite user")],
    ["a widget", "Title", 60, <Title key="t" />, press("Add note")],
    ["one's own account", "Display name", 80, <AccountCard key="a" account={ADA} />, async () => { await page.props(page.one("form")).onSubmit?.({ preventDefault() {} }); }],
  ])("of %s stays with the limit, and nothing is sent", async (_what, name, limit, node, go) => {
    await page.render(node);
    await page.settle();
    const typed = long(limit);
    await page.typeIn(field(name), typed);
    const says = `At most ${limit} characters.`;
    expect([field(name).value, page.wrong(field(name)), field(name).getAttribute("maxlength")]).toEqual([typed, says, null]);
    await go();
    await page.settle();
    expect([field(name).value, page.wrong(field(name)), sent]).toEqual([typed, says, []]);
    await page.typeIn(field(name), typed.slice(0, limit).trimEnd());
    expect(page.wrong(field(name))).toBeNull();
  });

  it("of a pasted basemap stays with the limit", async () => {
    await page.render(<CustomBasemapSection custom={null} onSave={async () => true} onRemove={() => {}} />);
    await page.press(page.all("button").find((each) => each.textContent.endsWith("Custom…"))!);
    await page.typeIn(field("Name"), long(120));
    expect([field("Name").value, page.wrong(field("Name"))]).toEqual([long(120), "At most 120 characters."]);
  });
});

it("the limits are the server's", () => {
  expect([PROJECT_NAME_MAX, RECIPE_NAME_MAX, CUSTOM_NAME_MAX]).toEqual([NAME_LIMIT, NAME_LIMIT, NAME_LIMIT]);
});

/** A browser cuts what is pasted at `maxLength` and says nothing. These
 * fields hold longer texts, an address or a unit, and no name. */
it("no field that holds a name lets the browser cut it", () => {
  const found = execFileSync("git", ["grep", "-c", "--untracked", "maxLength={", "--", "src/components/*.tsx", ":!*.test.tsx"], { encoding: "utf8" }).trim().split("\n");
  expect(found).toEqual([
    "src/components/builder/export/ExportOptionsRail.tsx:1",
    "src/components/builder/widget-editor/WidgetDraftEditor.tsx:3",
    "src/components/settings/BasemapsCard.tsx:1",
    "src/components/settings/SatelliteCard.tsx:1",
    "src/components/settings/SignInCard.tsx:2",
    "src/components/workflow-canvas/NoteNode.tsx:1",
  ]);
});
