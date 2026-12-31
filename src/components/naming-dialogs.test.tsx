import { useLayoutEffect, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TemplateDetail } from "@/lib/templates/card";
import type { ProjectsWorld } from "./projects/read";
import { HostElement } from "./testing/dom-host";
import { mountForm } from "./testing/field-host";
import { SignedIn } from "./sharing/signed-in";
import { NewWorkflowDialog } from "./NewWorkflowDialog";
import { ProjectsScreen } from "./ProjectsScreen";
import { SaveResultAsDataset } from "./SaveResultAsDataset";
import { TemplateCopyDialog } from "./templates/TemplateCopyDialog";
import { Dialog } from "./ui/Dialog";
import { TextInput } from "./ui/Field";

/**
 * The four dialogs that ask for a name and check it when a button is
 * pressed. A refused name is said under the field, marks the field, and
 * takes the focus back to it; one letter clears it. A request that failed
 * for another reason is said and leaves the field alone.
 */

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("./builder/drawer/use-operations", () => ({ useOperations: () => ({ operations: [] }) }));
// Without a place as it opens, as in a browser, which measures it first.
vi.mock("./sql/use-anchored", () => ({ useAnchored: (open: boolean) => {
  const [place, put] = useState<{ top: number; left: number } | null>(null);
  useLayoutEffect(() => { if (open) put({ top: 0, left: 0 }); }, [open]);
  return place;
} }));
vi.mock("./use-view-prefs", async (original) => ({
  ...(await original<typeof import("./use-view-prefs")>()),
  useViewPrefs: () => ({ view: "grid", sort: "updated", settled: true, setView: vi.fn(), setSort: vi.fn() }),
}));
vi.mock("./projects/read", () => ({
  useProjectsWorld: () => ({
    state: { status: "ready", value: { projects: [], maps: [], workflows: [], tables: [] } satisfies ProjectsWorld },
    retry: vi.fn(), mutate: vi.fn(), refresh: vi.fn(async () => {}),
  }),
}));

const template = {
  id: "harbour", title: "Harbour stations", version: 2, kind: "map", present: false, size: 2_400_000, contents: null, steps: null, howMade: { datasets: [] },
} as unknown as TemplateDetail;

let form: ReturnType<typeof mountForm>;
/** What the server answers, by path; anything else is not found. */
let answers: Record<string, () => Response>;
const refusal = (status: number, code: string, message: string) => () => Response.json({ error: { code, message } }, { status });
beforeEach(() => {
  answers = {};
  vi.stubGlobal("fetch", vi.fn(async (input: string, init?: RequestInit) =>
    ((init?.method === "POST" && answers[input]) || refusal(404, "not_found", "Not found."))()));
  form = mountForm();
});
afterEach(() => {
  form.unmount();
  vi.unstubAllGlobals();
});

const DIALOGS = [
  {
    what: "New project", action: "Create", path: "/api/projects",
    open: async () => {
      await form.render(<SignedIn account={{ name: "Bo Lindqvist", sqlName: "bo" }}><ProjectsScreen /></SignedIn>);
      await form.press(form.all("button").find((b) => b.textContent.includes("New project"))!);
    },
  },
  { what: "New workflow", action: "Create", path: "/api/recipes", open: () => form.render(<NewWorkflowDialog projectId={null} onClose={() => {}} />) },
  {
    what: "Make a copy", action: "Make a copy", path: "/api/templates/harbour/copy",
    open: () => form.render(<TemplateCopyDialog id="harbour" template={{ ...template, present: true }} onClose={() => {}} />),
  },
];
const field = () => form.all("input").find((input) => input.getAttribute("aria-label") === null)!;

describe.each(DIALOGS)("$what", ({ action, path, open }) => {
  it("opens with the cursor in the field for the name", async () => {
    await open();
    expect(document.activeElement).toBe(field());
  });

  it("says an empty name under the field, takes the focus there, and one letter clears it", async () => {
    await open();
    await form.type(field(), "  ");
    await form.press(form.button(action));
    expect(form.wrong(field())).toBe("Give it a name.");
    expect(form.focused()).toBe("input");
    expect(form.all('[role="alert"]')).toHaveLength(1);
    await form.type(field(), "B");
    expect(form.wrong(field())).toBeNull();
    expect(form.all('[role="alert"]')).toHaveLength(0);
  });

  it("does the same for a name the server refuses, pressed with the mouse or with Enter", async () => {
    answers[path] = refusal(400, "invalid_request", "That name cannot be used.");
    await open();
    for (const press of ["mouse", "Enter"]) {
      await form.type(field(), `Berlin ${press}`);
      if (press === "mouse") await form.press(form.button(action));
      else { field().focus(); await form.key(field(), "Enter"); }
      await form.settle();
      expect(form.wrong(field()), press).toBe("That name cannot be used.");
      expect(form.focused(), press).toBe("input");
    }
  });

  // A second of one name could not be told from the first in the lists of projects.
  if (path !== "/api/recipes") it("asks for a number where a project has the name", async () => {
    await open();
    await form.type(field(), "Berlin");
    await form.press(form.button(action));
    await form.settle();
    const sent = vi.mocked(fetch).mock.calls.find(([input, init]) => input === path && init?.method === "POST");
    expect(JSON.parse(String(sent![1]!.body))).toMatchObject({ name: "Berlin", distinctName: true });
  });

  it("says a failed request and leaves the field and the focus alone", async () => {
    answers[path] = refusal(503, "internal", "The server is busy. Try again in a moment.");
    await open();
    await form.type(field(), "Berlin");
    await form.press(form.button(action));
    await form.settle();
    expect(form.one('[role="alert"]').textContent).toBe("The server is busy. Try again in a moment.");
    expect(form.wrong(field())).toBeNull();
    expect(form.focused()).toBe("button");
  });
});

describe("a template that has to be downloaded first", () => {
  it("does not blame the name when the download fails, whatever the server calls it", async () => {
    answers["/api/templates/harbour/fetch"] = refusal(400, "invalid_request", "The template could not be downloaded.");
    await form.render(<TemplateCopyDialog id="harbour" template={template} onClose={() => {}} />);
    await form.press(form.button("Make a copy"));
    await form.settle();
    expect(form.one('[role="alert"]').textContent).toBe("The template could not be downloaded.");
    expect(form.wrong(field())).toBeNull();
    expect(form.focused()).toBe("button");
  });
});

describe("Save as dataset", () => {
  const press = () => form.press(form.button("Save as dataset"));
  const panelText = () => form.one('[role="group"]').textContent;
  const off = (words: string) => form.button(words).hasAttribute("disabled");
  const show = (propose: () => string, onSaved?: (name: string) => void) =>
    form.render(<SaveResultAsDataset sql="SELECT 1" propose={propose} onSaved={onSaved} />);
  const open = async () => {
    await show(() => "Bus stops");
    await press();
  };

  it("proposes a name as it opens, says who will see it, and keeps a typed name while it is closed", async () => {
    let free = "bus_stops_result";
    await show(() => free);
    free = "bus_stops_result_2";
    await press();
    expect(field().value).toBe("bus_stops_result_2");
    expect(form.one('[role="group"]').textContent).toContain("Only you will see it, until you add it to a shared project.");
    // Closed and opened again: another proposal where nothing was typed, or
    // where it was taken out again.
    for (const typed of [null, ""]) {
      if (typed !== null) await form.type(field(), typed);
      await form.press(form.button("Cancel"));
      free += "0";
      await press();
      expect(field().value).toBe(free);
    }
    await form.type(field(), "Stops I like");
    await form.press(form.button("Cancel"));
    await press();
    expect(field().value).toBe("Stops I like");
  });

  it("opens with the cursor in the name and its text selected, the first time and again", async () => {
    const selected = vi.spyOn(HostElement.prototype as unknown as { select: () => void }, "select");
    await show(() => "Bus stops");
    for (const time of ["first", "again"]) {
      selected.mockClear();
      await press();
      expect([document.activeElement === (field() as unknown), selected.mock.calls.length > 0], time).toEqual([true, true]);
      await form.press(form.button("Cancel"));
    }
  });

  it("starts with a new proposal after a save, whatever was typed for the last one", async () => {
    answers["/api/operations/run"] = () => Response.json({ run: { id: "r1", state: "succeeded", output: { id: "d1", name: "stops_i_like" } } }, { status: 202 });
    const saved: string[] = [];
    await show(() => `query_result${saved.length ? "_2" : ""}`, (name) => saved.push(name));
    await press();
    await form.type(field(), "Stops I like");
    await form.press(form.button("Save"));
    await form.settle();
    expect(saved).toEqual(["stops_i_like"]);
    await press();
    expect(field().value).toBe("query_result_2");
  });

  it("says a taken name under the field as it would be stored, takes the focus there, and one letter clears it", async () => {
    answers["/api/operations/run"] = refusal(409, "name_taken", 'A table named "bus_stops" already exists.');
    await open();
    await form.press(form.button("Save"));
    await form.settle();
    expect(form.wrong(field())).toBe("You already have a dataset called “bus_stops”. Choose another name.");
    expect(form.focused()).toBe("input");
    // The one line under the field, and nothing to press for that name.
    expect(panelText()).not.toContain("stored as");
    expect(off("Save")).toBe(true);
    await form.type(field(), "Bus stops 2");
    expect(form.all('[role="alert"]')).toHaveLength(0);
    expect(panelText()).toContain("stored as bus_stops_2");
    expect(off("Save")).toBe(false);
  });

  it("says nothing of a name taken before once it is opened again with another proposal", async () => {
    answers["/api/operations/run"] = refusal(409, "name_taken", 'A table named "stops" already exists.');
    let free = "stops";
    await show(() => free);
    await press();
    await form.press(form.button("Save"));
    await form.settle();
    expect(form.wrong(field())).toContain("already have a dataset");
    free = "stops_2";
    await form.press(form.button("Cancel"));
    await press();
    expect([field().value, form.wrong(field()), off("Save")]).toEqual(["stops_2", null, false]);
  });

  it("says a name that is none as it is typed, alone and with Save off, so a lost connection is never the name's", async () => {
    await open();
    for (const [typed, words] of [["", "The result needs a name."], ["!!!", "The name needs a letter from a to z or a digit."]]) {
      await form.type(field(), typed);
      expect(form.wrong(field())).toBe(words);
      expect(panelText()).not.toContain("stored as");
      expect(off("Save")).toBe(true);
      await form.press(form.button("Save"));
      await form.settle();
    }
    expect(vi.mocked(fetch).mock.calls.filter(([, init]) => init?.method === "POST")).toHaveLength(0);
    // The name is right and the server out of reach: said, and the field left alone.
    await form.type(field(), "Bus stops");
    vi.mocked(fetch).mockRejectedValueOnce(new TypeError("offline"));
    await form.press(form.button("Save"));
    await form.settle();
    expect(form.one('[role="alert"]').textContent).toBe("The dataset could not be saved.");
    expect(form.wrong(field())).toBeNull();
    expect(form.focused()).toBe("button");
  });

  it("does not blame the name for a query that failed", async () => {
    answers["/api/operations/run"] = refusal(400, "sql_error", "The query no longer runs.");
    await open();
    await form.press(form.button("Save"));
    await form.settle();
    expect(form.one('[role="alert"]').textContent).toBe("The query no longer runs.");
    expect(form.wrong(field())).toBeNull();
    expect(form.focused()).toBe("button");
  });
});

it("a window whose field cannot be typed in yet keeps the focus itself", async () => {
  await form.render(<Dialog label="New project" onClose={() => {}}><TextInput aria-label="Name" autoFocus disabled /></Dialog>);
  expect(document.activeElement?.getAttribute("role")).toBe("dialog");
});
