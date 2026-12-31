import { act, useEffect, useState } from "react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mountForm } from "@/components/testing/field-host";
import { OPERATIONS } from "@/lib/operations/catalog";
import { ParameterRow } from "./parameter-controls";
import type { Calculation } from "./refused-calculation";

/**
 * The calculations a tool carries over, in a workflow's step: each row's name
 * goes back to the one that was saved for that row, wherever it stands by now.
 */
let page: ReturnType<typeof mountForm>;
beforeEach(() => { page = mountForm(); });
afterEach(() => page.unmount());

const carry = OPERATIONS.find((operation) => operation.id === "spatial_join")!.parameters.find((parameter) => parameter.name === "carry")!;
const row = (as?: string, field = "pop"): Calculation => ({ aggregate: "sum", field, ...(as !== undefined && { as }) });
const TWO = [row("a_sum", "a"), row("b_sum", "b")];

let shown: Calculation[], store: (rows: Calculation[]) => void, elsewhere: (rows: Calculation[]) => void;
/** The step's form: what is typed stands in it, and the server has what `store` says. */
function Step({ first = TWO }: { first?: Calculation[] }) {
  const [rows, setRows] = useState<unknown>(first), [stored, setStored] = useState(first);
  useEffect(() => {
    shown = rows as Calculation[];
    store = setStored;
    elsewhere = (next) => { setRows(next); setStored(next); };
  }, [rows]);
  return <ParameterRow parameter={carry} value={rows} accepted={{ carry: stored }} ofInputTable={null} onChange={setRows} />;
}
const names = () => page.all("input").filter((each) => each.getAttribute("data-carry-as") !== null);
const values = () => names().map((each) => each.value);
const press = (label: string) => page.press(page.button(label));
/** Types a name and takes it back: what stands there then. */
async function takeBack(at: number, typed: string) {
  await page.typeIn(names()[at], typed);
  expect(values()[at]).toBe(typed);
  expect(await page.pressKey("Escape"), "the key was taken").toBe(true);
  return values()[at];
}

describe("the name of a calculation, taken back", () => {
  it("is the row's own, also where the list is as long as it was", async () => {
    await page.render(<Step />);
    await press("Remove value 1");
    await press("Add a value");
    expect(values()).toEqual(["b_sum", ""]);
    expect(await takeBack(0, "b_total")).toBe("b_sum");
    expect(shown[0]).toEqual(TWO[1]);
    // A row nobody has saved has no name to go back to.
    expect(await takeBack(1, "how_many")).toBe("");
  });

  it("follows what was saved meanwhile, by the row it was saved for", async () => {
    await page.render(<Step />);
    await press("Remove value 1");
    const without = shown;
    await page.typeIn(names()[0], "b_total");
    const named = shown;
    await press("Add a value");
    // The saves come in behind what is typed, one after the other.
    await act(async () => store(without));
    expect(await takeBack(0, "b_all")).toBe("b_sum");
    await page.typeIn(names()[0], "b_total");
    await act(async () => store(named));
    expect(await takeBack(0, "b_all")).toBe("b_total");
    expect(await takeBack(1, "how_many")).toBe("");
    await act(async () => store([...named, { aggregate: "count", as: undefined }]));
    expect(await takeBack(0, "b_all")).toBe("b_total");
  });

  it("is what stood in the field before, where the list was made elsewhere and the row is not in it", async () => {
    await page.render(<Step />);
    await act(async () => elsewhere([row("c_sum", "c"), row("d_sum", "d"), row("b_sum", "b")]));
    expect(await takeBack(1, "d_all")).toBe("d_sum");
    // Another list again, while a name of this one is typed.
    await page.typeIn(names()[1], "d_all");
    await act(async () => store([row("d_mean", "d"), row("b_sum", "b")]));
    expect(await page.pressKey("Escape")).toBe(true);
    expect(values()).toEqual(["c_sum", "d_sum", "b_sum"]);
    expect(await takeBack(2, "b_all"), "the same row in both").toBe("b_sum");
  });

  it("stays with its row on the page, so the field keeps the focus when a row above it goes", async () => {
    await page.render(<Step />);
    const [, second] = names();
    second.focus();
    await act(async () => page.button("Remove value 1").click());
    expect(names()[0]).toBe(second);
  });
});
