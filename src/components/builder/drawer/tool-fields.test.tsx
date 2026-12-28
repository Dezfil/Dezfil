import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mountForm } from "@/components/testing/field-host";
import { OPERATIONS } from "@/lib/operations/catalog";
import type { TableListing } from "../../api";
import { ParameterRow } from "./parameter-controls";
import { ParameterForm } from "./ParameterForm";

/** The settings of a tool: how each is named, and what stands under a
 * setting that is wrong while the person types. */

vi.mock("./use-dry-run", async (original) => ({
  ...(await original<typeof import("./use-dry-run")>()),
  useDryRun: () => ({ state: "waiting" }),
}));
vi.mock("./TablePicker", () => ({ TablePicker: () => null }));

let form: ReturnType<typeof mountForm>;
beforeEach(() => { form = mountForm(); });
afterEach(() => form.unmount());

const tool = (id: string) => OPERATIONS.find((operation) => operation.id === id)!;
const setting = (id: string, name: string) => tool(id).parameters.find((parameter) => parameter.name === name)!;
const tables = [
  { id: "t1", name: "stops", qualifiedName: "stops", rowCount: 3, geometryColumn: "geom", geometryType: "POINT", importedAt: "2026-10-01T10:00:00Z" },
  ...Array.from({ length: 10 }, (_, i) => ({ id: `n${i}`, name: `near${"x".repeat(i)}`, rowCount: 1, geometryColumn: null, geometryType: null, importedAt: "2026-10-01T10:00:00Z" })),
] as unknown as TableListing[];
const open = (id = "buffer") =>
  form.render(<ParameterForm operation={tool(id)} tables={tables} recipes={[]} originLayer={null} busy={false} error={null} onRun={() => {}} />);
/** A setting that keeps what is typed, as the forms do. */
function Kept({ id, name, start, refusal }: { id: string; name: string; start?: unknown; refusal?: string }) {
  const [value, setValue] = useState<unknown>(start);
  return <ParameterRow parameter={setting(id, name)} value={value} ofInputTable={null} givenColumns={[]} refusal={refusal} onChange={setValue} />;
}
const polite = () => form.one('[aria-live="polite"]').textContent;

describe("how a setting is named", () => {
  it("starts with one capital, its unit after it and quieter", async () => {
    await open();
    expect(form.all("label").map((label) => label.textContent)).toEqual(["Distance (m)", "Table name"]);
    expect(form.one("small").textContent).toBe("(m)");
    const named = OPERATIONS.flatMap((operation) => operation.parameters).find((parameter) => parameter.name === "max_distance")!;
    await form.render(<ParameterRow parameter={named} value={undefined} ofInputTable={null} onChange={() => {}} />);
    expect(form.one("label").textContent).toBe("Max distance (m)");
    await form.render(<Kept id="sql_step" name="sql" />);
    expect(form.one("label").textContent).toBe("SQL");
  });
});

describe("a result's name that is taken", () => {
  it("is said once for ten names typed on, never takes the focus, and goes with the first free one", async () => {
    await open();
    const name = form.one("[data-output-name]");
    const heard: string[] = [];
    const place = () => form.all('[aria-live="polite"]').find((element) => element.parentNode === name.parentNode)!.textContent;
    name.focus();
    for (let i = 0; i < 10; i += 1) {
      const taken = `near${"x".repeat(i)}`;
      await form.type(name, taken);
      expect(form.wrong(name)).toContain(`“${taken}” already exists`);
      if (place() !== heard.at(-1)) heard.push(place());
    }
    expect(heard).toHaveLength(1);
    expect(form.all('[role="alert"]')).toHaveLength(0);
    expect(form.document.activeElement).toBe(name);
    await form.type(name, "far");
    expect(form.wrong(name)).toBeNull();
    expect(place()).toBe("");
    await form.type(name, "near");
    expect(place()).toContain("“near” already exists");
    await form.type(name, "");
    expect(form.wrong(name)).toBe("The result needs a name.");
    expect(place()).toBe("The result needs a name.");
  });

  it("stands right under the field, before what it is registered as", async () => {
    await open();
    const name = form.one("[data-output-name]");
    await form.type(name, "Near");
    const message = form.one("[data-name-problem]");
    expect(message.parentNode).toBe(name.parentNode);
    expect(message.textContent).toContain("“near” already exists");
    expect(form.main.textContent).toContain("Registered as near.");
  });
});

describe("a number out of its range", () => {
  it("marks its box, says the range politely and goes with the next number", async () => {
    await form.render(<Kept id="buffer" name="distance" start={500} />);
    const box = form.one('[data-param="distance"]');
    expect(form.wrong(box)).toBeNull();
    await form.type(box, "-5");
    expect(form.wrong(box)).toBe("A distance is more than 0 metres.");
    expect(form.one("[data-bounds-problem]").getAttribute("data-bounds-problem")).toBe("distance");
    expect(polite()).toBe("A distance is more than 0 metres.");
    expect(form.all('[role="alert"]')).toHaveLength(0);
    await form.type(box, "5");
    expect(form.wrong(box)).toBeNull();
    expect(polite()).toBe("");
  });

  it("marks only the box of a list that is broken or repeated", async () => {
    await form.render(<Kept id="isochrone" name="bands" start={[5, 10]} />);
    const box = (index: number) => form.one(`[data-param-item="bands-${index}"]`);
    await form.type(box(1), "5");
    expect(form.wrong(box(0))).toBeNull();
    expect(form.wrong(box(1))).toContain("appears twice");
    // An emptied list has no broken box: the first one, to type in, says it.
    await form.type(box(1), "");
    await form.type(box(0), "");
    expect(form.wrong(box(0))).toContain("At least");
  });
});

describe("a setting the server refused", () => {
  it.each([
    ["a text", "filter_rows", "value"],
    ["a choice", "filter_rows", "comparison"],
    ["a column", "filter_rows", "field"],
    ["a number", "buffer", "distance"],
  ])("marks %s with the server's reason under it, politely", async (_kind, id, name) => {
    await form.render(<Kept id={id} name={name} refusal="That cannot be used here." />);
    const field = form.one(`[data-param="${name}"]`);
    expect(form.wrong(field)).toBe("That cannot be used here.");
    expect(form.one(`[data-refusal="${name}"]`).textContent).toBe("That cannot be used here.");
    expect(polite()).toBe("That cannot be used here.");
  });

  it("says one thing at a time: the range first", async () => {
    await form.render(<Kept id="buffer" name="distance" start={-5} refusal="The server says no." />);
    expect(form.wrong(form.one('[data-param="distance"]'))).toBe("A distance is more than 0 metres.");
    expect(form.main.textContent).not.toContain("The server says no.");
  });
});
