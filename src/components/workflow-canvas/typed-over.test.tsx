import { act, useEffect, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import LISTED from "../../text-fields.json";
import { HostElement } from "../testing/dom-host";
import { mountForm } from "../testing/field-host";
import type { WorkflowListing } from "../workflow-model";
import { CrumbName } from "../WorkflowScreen";
import { layoutOf, note } from "./canvas-fixtures";
import { NoteActionsContext } from "./note-actions";
import { NoteNode } from "./NoteNode";
import { noteFlowNode, noteNodeId } from "./to-flow";
import type { UnsavedChange } from "./unsaved-changes";
import { useUnsavedChanges } from "./use-unsaved-changes";
import { useWorkflowEditorPort } from "./use-workflow-editor-port";
import { useWorkflowName } from "./use-workflow-name";
import { WorkflowDocument } from "./workflow-document";
import type { PageRead } from "./workflow-read";
import { CanvasRecoveryContext } from "./WorkflowRecovery";

/**
 * Two people on one workflow: Ada has something typed in a field that saves
 * when it is left, Bob saves the workflow, and a turn of the assistant ends on
 * Ada's page, which then reads the workflow again. Where Bob changed the same
 * text, the page stops and lists hers, and nothing is written over his.
 */

vi.mock("next/dynamic", () => ({ default: () => () => null }));
vi.mock("@xyflow/react", async (original) => ({ ...(await original<object>()), NodeResizer: () => null }));

type Stored = { name: string; note: string; other: string; revision: number };
let stored: Stored, page: ReturnType<typeof mountForm>, document: WorkflowDocument, changes: UnsavedChange[], turn: () => Promise<void>;
const recipeOf = ({ name, revision }: Stored) => ({ id: "w", name, steps: [], editRevision: `r${revision}` }) as unknown as WorkflowListing;
const layout = ({ note: text, other, revision }: Stored) => ({ ...layoutOf({}, [note({ id: "n", text }), note({ id: "o", text: other })]), editRevision: `r${revision}` });
/** Somebody saves the workflow, on another page. */
const elsewhere = (change: Partial<Stored>) => { stored = { ...stored, ...change, revision: stored.revision + 1 }; };

function Page() {
  const [live, setLive] = useState<PageRead | null>({ recipe: recipeOf(stored), layout: layout(stored) } as PageRead);
  const port = useWorkflowEditorPort("w", document, { observe: async () => {} } as never, async () => true, setLive);
  const { rename } = useWorkflowName(document, { say() {}, sayFor() {}, hush() {} });
  const [editing, setEditing] = useState(false);
  const notes = live!.layout.notes, nodes = notes.map((each, order) => noteFlowNode(each, false, order));
  const listed = useUnsavedChanges(nodes, live!.layout, document.stale);
  useEffect(() => { changes = listed; turn = () => port.turn(async () => {}); });
  const commit = (id: string, text: string) => {
    setEditing(false);
    if (notes.find((each) => each.id === id)!.text !== text) void document.send("/api/recipes/w/layout", { method: "PUT", body: JSON.stringify({ note: text }) });
  };
  return <CanvasRecoveryContext.Provider value={{ document, recover: async () => {} }}>
    <CrumbName name={live!.recipe.name} onRename={rename} />
    <button onClick={() => setEditing(true)}>Edit note</button>
    <NoteActionsContext.Provider value={{ commit, edit() {}, recolour() {}, duplicate() {}, remove() {}, resized() {}, canAdd: () => true }}>
      <NoteNode {...{ id: noteNodeId("n"), data: { ...nodes[0].data, editing }, selected: false, dragging: false } as unknown as Parameters<typeof NoteNode>[0]} />
    </NoteActionsContext.Provider>
  </CanvasRecoveryContext.Provider>;
}
const Listed = () => { const [, again] = useState(0); return <><button onClick={() => again((n) => n + 1)}>Again</button><CanvasRecoveryContext.Provider value={{ document, recover: async () => {} }}><Page /></CanvasRecoveryContext.Provider></>; };

beforeEach(async () => {
  stored = { name: "Flood risk", note: "Old words", other: "Other words", revision: 1 };
  document = new WorkflowDocument("w");
  document.install(recipeOf(stored), layout(stored));
  vi.stubGlobal("fetch", vi.fn(async (path: string, init: RequestInit = {}) => {
    if ((init.method ?? "GET") === "GET") return Response.json(path.endsWith("/layout") ? { layout: layout(stored) } : { recipe: recipeOf(stored) });
    if (new Headers(init.headers).get("X-Edit-Revision") !== `r${stored.revision}`) return Response.json({ error: { code: "stale_revision", message: "Changed." } }, { status: 409 });
    elsewhere(JSON.parse(String(init.body)) as Partial<Stored>);
    return Response.json(path.endsWith("/layout") ? { layout: layout(stored) } : { recipe: recipeOf(stored) });
  }));
  page = mountForm();
  // The cursor goes behind the last letter, and there is none here.
  Object.assign(HostElement.prototype, { setSelectionRange() {} });
  await page.render(<Listed />);
});
afterEach(() => { page.unmount(); Reflect.deleteProperty(HostElement.prototype, "setSelectionRange"); vi.unstubAllGlobals(); });

const CASES = {
  "src/components/PlaceName.tsx :: PlaceName": { opens: "Flood risk", at: "Workflow name", of: "name", hers: "Flood risk 2027", saved: "Flood risk 2027", his: "Floods", listed: { kind: "name", facts: ["Renamed to “Flood risk 2027”."] } },
  "src/components/workflow-canvas/NoteNode.tsx :: TypedTitle": { opens: "Edit note", at: "Note title", of: "note", hers: "Mine", saved: "---\nlabel: Mine\n---\nOld words", his: "His words", listed: { kind: "note", name: "Note “Mine”", facts: ["New text."] } },
  "src/components/workflow-canvas/NoteNode.tsx :: TypedNote": { opens: "Edit note", at: "Note text", of: "note", hers: "My words", saved: "My words", his: "His words", listed: { kind: "note", facts: ["New text."], copy: "My words" } },
} as const;
const field = (name: string) => [...page.all("input"), ...page.all("textarea")].find((each) => each.getAttribute("aria-label") === name)!;
const end = async () => { await act(async () => { await turn(); }); await page.settle(); await page.press(page.button("Again")); };

it("is one of these, wherever a workflow has one", () => {
  const places = ["src/components/PlaceName.tsx", "src/components/workflow-canvas/"];
  expect(LISTED.filter(({ kept, id }) => kept === "left" && places.some((place) => id.startsWith(place))).map(({ id }) => id).sort()).toEqual(Object.keys(CASES).sort());
});

describe.each(Object.entries(CASES))("%s", (_, { opens, at, of, hers, saved, his, listed }) => {
  const enter = async () => { await page.press(page.button(opens)); field(at).focus(); };
  const leave = async () => { await page.leave(field(at), page.document.body); await page.settle(); };

  it("writes nothing over his words after a turn of the assistant", async () => {
    await enter(); await page.typeIn(field(at), hers);
    elsewhere({ [of]: his });
    await end();
    expect(document.stale, "the page went on").toBe(true);
    expect(changes).toEqual([expect.objectContaining(listed)]);
    await leave();
    expect(stored[of]).toBe(his);
  });

  it("goes on where he changed something else, and is saved as it is left", async () => {
    await enter(); await page.typeIn(field(at), hers);
    elsewhere({ other: "His other words" });
    await end();
    expect([document.stale, field(at).value]).toEqual([false, hers]);
    await leave();
    expect([stored[of], stored.other]).toEqual([saved, "His other words"]);
  });

  it("holds nothing where nothing was typed in it", async () => {
    await enter();
    elsewhere({ [of]: his });
    await end();
    expect(document.stale).toBe(false);
    await leave();
    expect(stored[of]).toBe(his);
  });
});

it("holds a note's title that is typed also once the text is entered, which saves nothing", async () => {
  await page.press(page.button("Edit note"));
  field("Note title").focus();
  await page.typeIn(field("Note title"), "Mine");
  await page.leave(field("Note title"), field("Note text"));
  field("Note text").focus();
  elsewhere({ note: "His words" });
  await end();
  expect(document.stale, "the page went on").toBe(true);
  expect(changes).toEqual([expect.objectContaining({ kind: "note", name: "Note “Mine”", copy: "---\nlabel: Mine\n---\nOld words" })]);
  await page.leave(field("Note text"), page.document.body);
  await page.settle();
  expect(stored.note).toBe("His words");
});
