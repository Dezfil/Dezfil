import { act } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mountForm } from "@/components/testing/field-host";
import { RunFoot } from "./RunFoot";
import { useDryRun } from "./use-dry-run";
import { useTableColumns } from "./use-operations";

/** A connection that drops for a moment refuses nothing: the check before a
 * run says so, comes back by itself, and Run is off until it has. */

const made = { dryRun: { rowCount: 3, shapeCount: 3, shapeType: "POLYGON", counts: "counted", geometry: "classified", geometryType: "POLYGON" } };
const FORM = Symbol("form");
function Tool({ distance }: { distance: number }) {
  const gate = useDryRun({ operation: "buffer", parameters: { distance } });
  return <RunFoot waitingFor={null} complete gate={gate} shown={gate.state === "ready" ? gate.preview : null} running={null} failure={null} form={FORM} onRun={() => {}} />;
}

let form: ReturnType<typeof mountForm>, answer: () => Response;
const asked = vi.fn();
beforeEach(() => {
  vi.useFakeTimers({ now: 0 }); vi.spyOn(Math, "random").mockReturnValue(0);
  asked.mockClear();
  vi.stubGlobal("fetch", async () => { asked(); return answer(); });
  form = mountForm();
});
afterEach(() => { form.unmount(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
const pass = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const gone = (): Response => { throw new TypeError("Failed to fetch"); };
const run = () => form.one("[data-form-run]");
const words = () => form.all('[role="alert"]').map((line) => line.textContent);

it("says that the server cannot be reached, and checks again as soon as the connection is back", async () => {
  answer = gone;
  await form.render(<Tool distance={200} />);
  await pass(5_000);
  expect(words()).toEqual(["Couldn't check what this will produce. Is the server reachable?"]);
  expect(run().disabled).toBe(true);
  answer = () => Response.json(made);
  await act(async () => { window.dispatchEvent({ type: "online" } as Event); });
  await pass(0);
  expect(words()).toEqual([]);
  expect(run().disabled).toBe(false);
  expect(form.one("[data-dry-run]").textContent).toBe("Makes 3 polygons");
});

it("checks again by itself where the browser says nothing, less and less often", async () => {
  answer = gone;
  await form.render(<Tool distance={200} />);
  await pass(60_000);
  expect(asked.mock.calls.length).toBeLessThan(8);
  answer = () => Response.json(made);
  await pass(60_000);
  expect(run().disabled).toBe(false);
});

it("keeps what the server refused, and does not ask for it again", async () => {
  answer = () => Response.json({ error: { code: "invalid_request", message: "The distance must be a number of metres, more than 0." } }, { status: 400 });
  await form.render(<Tool distance={-1} />);
  await pass(300_000);
  expect(words()).toEqual(["The distance must be a number of metres, more than 0."]);
  expect(asked).toHaveBeenCalledOnce();
  await act(async () => { window.dispatchEvent({ type: "online" } as Event); });
  await pass(5_000);
  expect(asked).toHaveBeenCalledOnce();
});

it("forgets the old values' check once others are there", async () => {
  answer = gone;
  await form.render(<Tool distance={200} />);
  await pass(1_000);
  answer = () => Response.json(made);
  await form.render(<Tool distance={300} />);
  await pass(400);
  expect(run().disabled).toBe(false);
  const so_far = asked.mock.calls.length;
  await pass(120_000);
  expect(asked.mock.calls.length).toBe(so_far);
});

it("reads a table's columns once the connection is back, and does not take it for a table without any", async () => {
  function Columns() {
    const { columns } = useTableColumns("stops");
    return <p data-columns>{columns === null ? "unknown" : columns.map(({ name }) => name).join()}</p>;
  }
  answer = gone;
  await form.render(<Columns />);
  await pass(500);
  expect(form.one("[data-columns]").textContent).toBe("unknown");
  answer = () => Response.json({ columns: [{ name: "line", type: "VARCHAR" }] });
  await pass(1_000);
  expect(form.one("[data-columns]").textContent).toBe("line");
});
