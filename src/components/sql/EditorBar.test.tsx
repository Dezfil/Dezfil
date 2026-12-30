import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomHost } from "../testing/dom-host";
import { EditorBar } from "./EditorBar";

/**
 * The bar under the SQL editor: one Clear, the keys of the person's own
 * computer, one place for Run query, Run selection and Cancel, and the list
 * of keys, which works by keyboard. That it is one row at every width is a
 * browser case.
 */

vi.mock("./use-anchored", () => ({ useAnchored: () => ({ top: 0, left: 0 }) }));

let host: ReturnType<typeof installDomHost>, root: ReturnType<typeof createRoot>;
const nothing = () => {};
const on = (platform: string) => vi.stubGlobal("navigator", { platform });
const show = (props: Partial<React.ComponentProps<typeof EditorBar>> = {}) =>
  act(async () => {
    root.render(<EditorBar snippets={{ table: null, geometryColumn: null }} onSnippet={nothing} onClear={nothing} says="" edited={false} running={false} selecting={false} onRun={nothing} onCancel={nothing} {...props} />);
  });
const buttons = () => host.document.body.querySelectorAll("button");
const run = () => buttons().at(-1)!;
/** Its name: what stands on it without what is hidden from a screen reader. */
const nameOf = (b: ReturnType<typeof run>) => b.childNodes.filter((n) => !(n as typeof b).getAttribute?.("aria-hidden")).map((n) => n.textContent).join("");

beforeEach(() => {
  host = installDomHost();
  root = createRoot(host.document.body as unknown as Element);
});
afterEach(() => { act(() => root.unmount()); host.uninstall(); vi.unstubAllGlobals(); });

describe("the Run button", () => {
  it.each([["MacIntel", "⌘ Enter", "Meta+Enter"], ["Win32", "Ctrl Enter", "Control+Enter"], ["Linux x86_64", "Ctrl Enter", "Control+Enter"]])("on %s shows %s and is still called Run query", async (platform, keys, said) => {
    on(platform);
    await show();
    expect(run().textContent).toBe(`Run query${keys}`);
    expect(nameOf(run())).toBe("Run query");
    expect(run().getAttribute("aria-keyshortcuts")).toBe(said);
  });

  it("is the last thing in the bar as Run query, Run selection and Cancel", async () => {
    on("MacIntel");
    const pressed: string[] = [];
    const does = { onRun: () => pressed.push("run"), onCancel: () => pressed.push("cancel") };
    for (const [props, name] of [[{}, "Run query"], [{ selecting: true, edited: true }, "Run selection"], [{ running: true, selecting: true }, "Cancel"]] as const) {
      await show({ ...props, ...does });
      expect(nameOf(run())).toBe(name);
      await act(async () => { run().click(); });
    }
    expect(pressed).toEqual(["run", "run", "cancel"]);
  });
});

it("has one Clear, which keeps its name without its word", async () => {
  on("MacIntel");
  await show({ says: "Restored your last draft." });
  const clears = buttons().filter((b) => b.textContent.includes("Clear"));
  expect(clears).toHaveLength(1);
  expect(clears[0].getAttribute("aria-label")).toBe("Clear");
  expect(host.document.body.textContent).toContain("Restored your last draft.");
});

it("says that a query runs instead of what it said before", async () => {
  on("MacIntel");
  await show({ says: "Cancelled.", running: true });
  expect(host.document.querySelector('[role="status"]')!.textContent).toBe("Running…");
});

describe("the list of keys", () => {
  const keys = () => buttons().find((b) => b.getAttribute("aria-label") === "Keyboard shortcuts")!;
  const list = () => host.document.querySelector('[role="dialog"]');
  const press = () => act(async () => { keys().click(); });

  it("says what each does, in the keys of this computer, and has the focus", async () => {
    on("Win32");
    await show();
    await press();
    expect(list()!.querySelectorAll("dl")[0].childNodes.map((row) => row.childNodes.map((part) => part.textContent))).toEqual([
      ["Run the query, or only what is selected", "Ctrl Enter"],
      ["Search the tables", "Ctrl K"],
      ["Comment a line", "Ctrl /"],
      ["Complete a name", "Ctrl Space"],
    ]);
    expect(keys().getAttribute("aria-expanded")).toBe("true");
    expect(host.document.activeElement).toBe(list());
    await press();
    expect(list()).toBeNull();
  });
});
