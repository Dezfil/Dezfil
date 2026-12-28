import { readFileSync } from "node:fs";
import { act, useState } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { HostElement, HostEvent, installDomHost } from "../testing/dom-host";
import { Button } from "./Button";
import { Dialog } from "./Dialog";
import { FieldBox, FieldLabel, FieldMessage, Select, TextInput, fieldError } from "./Field";
import { useRefusalFocus } from "./use-refusal-focus";

/**
 * The kit's field pieces: what each draws and what it tells a reader who
 * does not see it, and where the focus lands after a press that was refused.
 * How they look is a browser's to say (e2e/form-fields.spec.ts).
 */

let host: ReturnType<typeof installDomHost>;
let root: ReturnType<typeof createRoot>;
let main: HostElement;
const hostFocus = HostElement.prototype.focus;
/** What React wired on an element: the host has no input events of its own. */
const props = (element: HostElement) => {
  const key = Object.keys(element).find((name) => name.startsWith("__reactProps$"))!;
  return (element as unknown as Record<string, { onChange: (e: unknown) => void; onKeyDown: (e: unknown) => void }>)[key];
};
/** React asks an old browser's way for input events when a field takes the focus here. */
const legacy = HostElement.prototype as unknown as { attachEvent?: () => void; detachEvent?: () => void };
beforeEach(() => {
  host = installDomHost();
  legacy.attachEvent = legacy.detachEvent = () => undefined;
  // A browser's rules: what is removed or disabled takes no focus.
  HostElement.prototype.focus = function (this: HostElement) {
    if (!this.isConnected || this.disabled) return;
    hostFocus.call(this);
    this.dispatchEvent(new HostEvent("focusin", { bubbles: true }));
  };
  main = host.document.createElement("main");
  host.document.body.appendChild(main);
  root = createRoot(main as unknown as Element);
});
afterEach(() => {
  act(() => root.unmount());
  HostElement.prototype.focus = hostFocus;
  delete legacy.attachEvent;
  delete legacy.detachEvent;
  host.uninstall();
});
const all = (selector: string) => host.document.querySelectorAll(selector);
const one = (selector: string) => host.document.querySelector(selector)!;
const button = (text: string) => all("button").find((b) => b.textContent === text)!;

describe("the dropdown", () => {
  it("is a real select in a frame that carries the place's class, with a caret nobody is told about", () => {
    const html = renderToStaticMarkup(
      <Select tier="place" className="sort" aria-label="Sort maps" data-attn defaultValue="name">
        <option value="name">Name</option>
      </Select>,
    );
    const frame = /^<span data-size="place" class="([^"]*)">/.exec(html);
    expect(frame?.[1].split(" ")).toContain("sort");
    const select = /<select ([^>]*)>/.exec(html)![1];
    expect(select).toContain('aria-label="Sort maps"');
    expect(select).toContain("data-attn");
    expect(select).not.toContain("sort\"");
    expect(html).toMatch(/<\/select><span class="[^"]*" aria-hidden="true"><svg/);
  });
});

describe("the name of a field", () => {
  it("is a label for its field, or the words inside one that wraps it, with what explains it apart", () => {
    expect(renderToStaticMarkup(<FieldLabel htmlFor="name">Name</FieldLabel>)).toMatch(/^<label for="name" class="[^"]+">Name<\/label>$/);
    expect(renderToStaticMarkup(<FieldLabel note="optional">Note</FieldLabel>)).toMatch(/^<span class="[^"]+">Note<small>optional<\/small><\/span>$/);
  });
});

describe("the box", () => {
  it("is a div, or a label where a press on the sign should reach the field, and says when it is a row", () => {
    expect(renderToStaticMarkup(<FieldBox className="search"><input /></FieldBox>)).toMatch(/^<div class="[^"]* search"><input\/><\/div>$/);
    expect(renderToStaticMarkup(<FieldBox as="label" inner><input /></FieldBox>)).toMatch(/^<label data-inner="true" class="[^"]+"><input\/><\/label>$/);
  });
});

describe("a field in error", () => {
  it("says it is invalid and is described by its message, beside what described it already", () => {
    expect(fieldError("Give it a name.", "why", "rule")).toEqual({ "aria-invalid": true, "aria-describedby": "why rule" });
    expect(fieldError(null, "why", "rule")).toEqual({ "aria-invalid": undefined, "aria-describedby": "rule" });
    expect(fieldError(null, "why")).toEqual({ "aria-invalid": undefined, "aria-describedby": undefined });
  });

  it("announces a message after a press at once, and draws nothing without one", async () => {
    await act(async () => root.render(<FieldMessage id="why">{null}</FieldMessage>));
    expect(main.childNodes).toHaveLength(0);
    await act(async () => root.render(<FieldMessage id="why">Give it a name.</FieldMessage>));
    expect(one('[id="why"]').getAttribute("role")).toBe("alert");
    expect(main.textContent).toBe("Give it a name.");
  });

  it("announces a message that follows typing politely, in a place that stood before it", async () => {
    await act(async () => root.render(<FieldMessage id="why" polite>{null}</FieldMessage>));
    const place = one('[role="status"]');
    expect(place.textContent).toBe("");
    await act(async () => root.render(<FieldMessage id="why" polite>The result needs a name.</FieldMessage>));
    expect(one('[role="status"]')).toBe(place);
    expect(place.textContent).toBe("The result needs a name.");
    expect(one('[id="why"]').getAttribute("role")).toBeNull();
    await act(async () => root.render(<FieldMessage id="why" polite>{null}</FieldMessage>));
    expect(place.textContent).toBe("");
    expect(all('[id="why"]')).toHaveLength(0);
  });

  it("announces a name that stays taken once over ten letters, and another problem again", async () => {
    const heard: string[] = [];
    const say = async (words: string | null) => {
      await act(async () => root.render(<FieldMessage id="why" polite>{words}</FieldMessage>));
      const now = one('[role="status"]').textContent;
      if (now !== heard.at(-1)) heard.push(now);
    };
    await say(null);
    let typed = "";
    for (const letter of "roads_2026") {
      typed += letter;
      await say(`A table named “${typed}” already exists. Choose another name.`);
      expect(one('[id="why"]').textContent).toBe(`A table named “${typed}” already exists. Choose another name.`);
    }
    expect(heard).toEqual(["", "A table named “r” already exists. Choose another name."]);
    await say("The result needs a name.");
    expect(heard).toHaveLength(3);
  });
});

/** The New project dialog in little: Create refuses an empty name, and a
 * server refuses any other while the form is locked. */
function Naming({ answer }: { answer: () => Promise<string> }) {
  const [name, setName] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const { form, refused } = useRefusalFocus<HTMLDivElement>();
  const create = async () => {
    if (!name) {
      setProblem("Give it a name.");
      refused();
      return;
    }
    setBusy(true);
    setProblem(await answer());
    setBusy(false);
    refused();
  };
  return (
    <Dialog label="New project" onClose={() => undefined}>
      <div ref={form}>
        <TextInput aria-label="Name" value={name} disabled={busy} {...fieldError(problem, "why")}
          onChange={(e) => { setName(e.target.value); setProblem(null); }}
          onKeyDown={(e) => { if (e.key === "Enter") void create(); }} />
        <FieldMessage id="why">{problem}</FieldMessage>
        <Button busy={busy} onClick={() => void create()}>Create</Button>
      </div>
    </Dialog>
  );
}

describe("the focus after a refusal", () => {
  const field = () => one("input");
  const focused = () => {
    const el = host.document.activeElement;
    return el?.getAttribute("role") === "dialog" ? "dialog" : el?.tagName.toLowerCase();
  };
  const type = (value: string) => act(async () => props(field()).onChange({ target: { value } }));

  it("moves from the button into the field, and one letter clears the message", async () => {
    await act(async () => root.render(<Naming answer={async () => "taken"} />));
    button("Create").focus();
    await act(async () => button("Create").click());
    expect(focused()).toBe("input");
    expect(field().getAttribute("aria-invalid")).toBe("true");
    expect(field().getAttribute("aria-describedby")).toBe("why");
    await type("B");
    expect(all('[role="alert"]')).toHaveLength(0);
    expect(field().getAttribute("aria-invalid")).toBeNull();
  });

  it("lands in the field after the dialog has handed the focus back, pressed with the mouse or with Enter", async () => {
    for (const press of ["mouse", "Enter"]) {
      let settle: (answer: string) => void = () => {};
      await act(async () => root.render(<Naming key={press} answer={() => new Promise((r) => { settle = r; })} />));
      await type("Berlin");
      if (press === "mouse") {
        button("Create").focus();
        await act(async () => button("Create").click());
      } else {
        field().focus();
        await act(async () => props(field()).onKeyDown({ key: "Enter" }));
      }
      expect(focused(), press).toBe("dialog");
      await act(async () => settle("A project named “Berlin” exists."));
      expect(focused(), press).toBe("input");
      expect(one('[role="alert"]').textContent).toBe("A project named “Berlin” exists.");
    }
  });
});

describe("the red of an error", () => {
  const css = readFileSync("src/components/ui/Field.module.css", "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  const drawn = (token: string) => [...css.matchAll(new RegExp(`([\\w-]+)\\s*:[^;{}]*var\\(${token}\\)`, "g"))].map(([, property]) => property);

  it("steps for the words alone: the sign and the edges keep the plain red", () => {
    expect(drawn("--danger-text")).toEqual(["color"]);
    expect(drawn("--danger")).toEqual(["border-color", "border-color", "color"]);
  });
});
