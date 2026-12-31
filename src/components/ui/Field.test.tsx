import { readFileSync } from "node:fs";
import { useState } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mountForm } from "../testing/field-host";
import { Button } from "./Button";
import { Dialog } from "./Dialog";
import { FieldBox, FieldLabel, FieldMessage, Select, TextInput, fieldError } from "./Field";
import { useRefusalFocus } from "./use-refusal-focus";

/**
 * The kit's field pieces: what each draws and what it tells a reader who
 * does not see it, and where the focus lands after a press that was refused.
 * How they look is a browser's to say (e2e/form-fields.spec.ts).
 */

let form: ReturnType<typeof mountForm>;
beforeEach(() => { form = mountForm(); });
afterEach(() => form.unmount());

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
    expect(renderToStaticMarkup(<FieldLabel note="optional">Note</FieldLabel>)).toMatch(/^<span class="[^"]+">Note <small>optional<\/small><\/span>$/);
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
    await form.render(<FieldMessage id="why">{null}</FieldMessage>);
    expect(form.main.childNodes).toHaveLength(0);
    await form.render(<FieldMessage id="why">Give it a name.</FieldMessage>);
    expect(form.one('[id="why"]').getAttribute("role")).toBe("alert");
    expect(form.main.textContent).toBe("Give it a name.");
  });

  it("announces a message that follows typing politely, in a place that stood before it", async () => {
    await form.render(<FieldMessage id="why" polite>{null}</FieldMessage>);
    const place = form.one('[aria-live="polite"]');
    expect(place.textContent).toBe("");
    await form.render(<FieldMessage id="why" polite>The result needs a name.</FieldMessage>);
    expect(form.one('[aria-live="polite"]')).toBe(place);
    expect(place.textContent).toBe("The result needs a name.");
    expect(form.one('[id="why"]').getAttribute("role")).toBeNull();
    await form.render(<FieldMessage id="why" polite>{null}</FieldMessage>);
    expect(place.textContent).toBe("");
    expect(form.all('[id="why"]')).toHaveLength(0);
  });

  it("announces a name that stays taken once over ten letters, and another problem again", async () => {
    const heard: string[] = [];
    const say = async (words: string | null) => {
      await form.render(<FieldMessage id="why" polite>{words}</FieldMessage>);
      const now = form.one('[aria-live="polite"]').textContent;
      if (now !== heard.at(-1)) heard.push(now);
    };
    await say(null);
    let typed = "";
    for (const letter of "roads_2026") {
      typed += letter;
      await say(`A table named “${typed}” already exists. Choose another name.`);
      expect(form.one('[id="why"]').textContent).toBe(`A table named “${typed}” already exists. Choose another name.`);
    }
    expect(heard).toEqual(["", "A table named “r” already exists. Choose another name."]);
    await say("The result needs a name.");
    expect(heard).toHaveLength(3);
    // Right again, then taken again: that is news.
    await say(null);
    await say("A table named “roads” already exists. Choose another name.");
    expect(heard.slice(3)).toEqual(["", "A table named “roads” already exists. Choose another name."]);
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
  const field = () => form.one("input");

  it("moves from the button into the field, and one letter clears the message", async () => {
    await form.render(<Naming answer={async () => "taken"} />);
    await form.press(form.button("Create"));
    expect(form.focused()).toBe("input");
    expect(form.wrong(field())).toBe("Give it a name.");
    await form.type(field(), "B");
    expect(form.all('[role="alert"]')).toHaveLength(0);
    expect(field().getAttribute("aria-invalid")).toBeNull();
  });

  it("lands in the field after the dialog has handed the focus back, pressed with the mouse or with Enter", async () => {
    for (const press of ["mouse", "Enter"]) {
      let settle: (answer: string) => void = () => {};
      await form.render(<Naming key={press} answer={() => new Promise((r) => { settle = r; })} />);
      await form.type(field(), "Berlin");
      if (press === "mouse") await form.press(form.button("Create"));
      else {
        field().focus();
        await form.key(field(), "Enter");
      }
      expect(form.focused(), press).toBe("dialog");
      settle("A project named “Berlin” exists.");
      await form.settle();
      expect(form.focused(), press).toBe("input");
      expect(form.one('[role="alert"]').textContent).toBe("A project named “Berlin” exists.");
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

describe("a field of many lines on a page with a phone's form", () => {
  it("has a finger's height, however little it holds", () => {
    const rule = /:global\(\[data-phone-page\]\) textarea\.field \{([^}]*)\}/.exec(readFileSync("src/components/ui/Field.module.css", "utf8"))?.[1];
    expect(rule).toMatch(/min-height: 44px;/);
  });
});
