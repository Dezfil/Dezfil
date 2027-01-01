import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mountForm } from "@/components/testing/field-host";
import type { DataTable } from "@/lib/metadata/tables";
import { OPERATIONS } from "@/lib/operations/catalog";
import { validateSpatialJoin, type CarriedField } from "@/lib/operations/spatial-join";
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
  form.render(<ParameterForm operation={tool(id)} tables={tables} recipes={[]} originLayer={null} running={null} failure={null} onRun={() => {}} />);
/** A setting that keeps what is typed, as the forms do. */
function Kept({ id, name, start, refusal }: { id: string; name: string; start?: unknown; refusal?: string }) {
  const [value, setValue] = useState<unknown>(start);
  return <ParameterRow parameter={setting(id, name)} value={value} ofInputTable={null} refusal={refusal} onChange={setValue} />;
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

describe("what a tool still waits for", () => {
  it("is named after the words \"To run this\", so that no label runs into them", async () => {
    await open("clip");
    expect(form.one("[data-form-waiting]").textContent).toBe("To run this, choose features to cut and shape to cut to.");
    await open("sql_step");
    expect(form.one("[data-form-waiting]").textContent).toMatch(/^To run this, choose .*[^.]\.$/);
  });
});

describe("columns to check", () => {
  const list = (ofInputTable: string | null, inputChosen?: boolean) =>
    form.render(<ParameterRow parameter={setting("dissolve", "group_by")} value={undefined} ofInputTable={ofInputTable} inputChosen={inputChosen} onChange={() => {}} />);
  const said = () => form.one('[role="group"]').textContent;
  afterEach(() => vi.unstubAllGlobals());

  it("ask for an input only while none is chosen", async () => {
    await list(null);
    expect(said()).toBe("Choose an input first.");
    // Chosen, and its columns are there once the step that makes it has run.
    await list(null, true);
    expect(said()).toBe("");
  });

  it("say nothing while they are read, and why where there are none", async () => {
    let arrive!: (response: Response) => void;
    vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>((resolve) => { arrive = resolve; })));
    await list("stops");
    expect(said()).toBe("");
    arrive(Response.json({ columns: [] }));
    await form.settle();
    expect(said()).toBe("This input has no column to choose.");
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ columns: [{ name: "line", type: "VARCHAR" }] })));
    await list("near");
    await form.settle();
    expect(said()).toBe("line");
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ error: { code: "not_found", message: "There is no table with that name." } }, { status: 404 })));
    await list("gone");
    await form.settle();
    expect(said()).toBe("There is no table with that name.");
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

  it("stands right under the field, and alone: what a name is registered as is said of one that can be used", async () => {
    await open();
    const name = form.one("[data-output-name]");
    await form.type(name, "Near");
    const message = form.one("[data-name-problem]");
    expect(message.parentNode).toBe(name.parentNode);
    expect(message.textContent).toContain("“near” already exists");
    for (const unusable of ["Near", "", "!!!", "北京"]) {
      await form.type(name, unusable);
      expect(message.textContent, unusable).not.toBe("");
      expect(form.main.textContent, unusable).not.toContain("Registered as");
    }
    await form.type(name, "Far away");
    expect(form.wrong(name)).toBeNull();
    expect(form.main.textContent).toContain("Registered as far_away.");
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

describe("a setting of several fields", () => {
  const labelOf = (words: string) => form.all("label").find((label) => label.textContent === words)!;

  it("names each band by its place, and a press on the setting's name reaches the first", async () => {
    await form.render(<Kept id="isochrone" name="bands" start={[5, 10]} />);
    const boxes = form.all("[data-param-item]");
    expect(boxes.map((box) => box.getAttribute("aria-label"))).toEqual(["Bands 1", "Bands 2", "Bands 3", "Bands 4"]);
    expect(labelOf("Bands (min)").getAttribute("for")).toBe(boxes[0].getAttribute("id"));
  });

  it.each([["spatial_join", "carry", "Bring over"], ["group_summarize", "aggregates", "Calculate"], ["group_summarize", "group_by", "Group by"]])(
    "reads the boxes of %s's %s as one group under its name", async (id, name, title) => {
      await form.render(<Kept id={id} name={name} start={[]} refusal="Choose at least one." />);
      const group = form.one('[role="group"]');
      expect(form.one(`[id="${group.getAttribute("aria-labelledby")}"]`).textContent).toBe(title);
      // Nothing to mark: what is wrong is said of the whole.
      expect(form.one(`[id="${group.getAttribute("aria-describedby")}"]`).textContent).toBe("Choose at least one.");
      expect(form.all('[aria-invalid="true"]')).toHaveLength(0);
      expect(form.all("label[for]").filter((label) => !form.document.querySelector(`[id="${label.getAttribute("for")}"]`))).toHaveLength(0);
    });

  const zones = { name: "zones", geometryColumn: "geom" } as DataTable;
  const cafes = { name: "cafes", geometryColumn: "geom" } as DataTable;
  /** The server's own words about these calculations. */
  const refused = (carry: CarriedField[]) => {
    try {
      validateSpatialJoin({ left: "zones", right: "cafes", predicate: "intersects", carry } as unknown as Parameters<typeof validateSpatialJoin>[0],
        { table: zones, columns: [{ name: "guests", type: "INTEGER" }, { name: "seats_sum", type: "INTEGER" }] },
        { table: cafes, columns: [{ name: "seats", type: "INTEGER" }, { name: "kind", type: "VARCHAR" }] });
    } catch (error) { return (error as Error).message; }
    throw new Error("nothing is refused");
  };
  const count: CarriedField = { aggregate: "count" };
  it.each<[string, CarriedField[], string]>([
    ["a name the dataset already has", [count, { aggregate: "mean", field: "seats", as: "guests" }], '[data-carry-as="1"]'],
    ["a name of its own making that it already has", [count, { aggregate: "sum", field: "seats" }], '[data-carry-as="1"]'],
    ["a name given twice", [{ ...count, as: "n" }, { aggregate: "min", field: "seats", as: "n" }], '[data-carry-as="1"]'],
    ["a column that is no number", [count, { aggregate: "sum", field: "kind" }], '[data-carry-field="1"]'],
    ["a column that is gone", [count, { aggregate: "max", field: "stars" }], '[data-carry-field="1"]'],
    ["a column not chosen", [count, { aggregate: "max" }], '[data-carry-field="1"]'],
  ])("marks the control of a calculation that is refused for %s", async (_what, carry, at) => {
    const words = refused(carry);
    await form.render(<Kept id="spatial_join" name="carry" start={carry} refusal={words} />);
    expect(form.all('[aria-invalid="true"]')).toHaveLength(1);
    expect(form.wrong(form.one(at))).toBe(words);
  });
});

describe("a result's name that somebody else's table has", () => {
  const theirs = { ...tables[0], id: "t9", name: "stops_buffer", qualifiedName: "jonas.stops_buffer" };
  const mine = { ...theirs, id: "t8", qualifiedName: "stops_buffer" };
  const named = async (...more: TableListing[]) => {
    await form.render(<ParameterForm key={more.length ? more[0].id : "none"} operation={tool("buffer")} tables={[tables[0], ...more]} recipes={[]} originLayer={null} running={null} failure={null}
      kept={{ params: { input: "stops" } } as never} onRun={() => {}} />);
    return form.one("[data-output-name]");
  };

  it("is free: two people may each have one of that name", async () => {
    const name = await named(theirs);
    expect(name.value).toBe("stops_buffer");
    expect(form.wrong(name)).toBeFalsy();
  });

  it("is taken where the table is one's own, in any letter case", async () => {
    const name = await named(mine);
    expect(name.value).toBe("stops_buffer_2");
    await form.type(name, "Stops_Buffer");
    expect(form.wrong(name)).toContain("already exists");
  });
});
