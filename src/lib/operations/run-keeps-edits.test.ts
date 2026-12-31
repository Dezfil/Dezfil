import { expect, it, vi } from "vitest";
import { shareProject } from "@/lib/test-support/sharing";
import { testAccountRequest } from "@/lib/test-support/accounts";
import { fileRecipe } from "@/lib/metadata/owned-projects";
import { editStep, renameRecipe } from "@/lib/metadata/owned-recipes";
import { getTableByName } from "@/lib/metadata/tables";
import { DELETE as discardRoute } from "@/app/api/recipes/[id]/steps/[stepId]/proposal/route";
import { PATCH as editRoute } from "@/app/api/recipes/[id]/steps/[stepId]/route";
import { PATCH as renameRoute } from "@/app/api/recipes/[id]/route";
import { startSingleRun } from "./cascade";
import * as reads from "./step-reads";
import { runBasisFixture } from "./run-basis-fixture";

/**
 * A run that ends is not a change of the workflow. The changed step's
 * settings now count and its table is new, and whoever read the workflow
 * before the run goes on from what they read: their next change is saved. A
 * change by somebody else is still one, whenever it was made.
 */

const f = runBasisFixture();
const params = (stepId: string) => ({ params: Promise.resolve({ id: f.id, stepId }) });
const send = (method: string, revision: string, body?: unknown, account = "runner") => testAccountRequest(
  new Request(`http://instance.test/api/recipes/${f.id}`, { method, headers: { "content-type": "application/json", "X-Edit-Revision": revision },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }) }), undefined, account);
const sqlOf = (n: number) => `SELECT ${n} AS n, 'run_basis_hold' AS marker`;
const patch = (stepId: string, revision: string, body: unknown, account?: string) => editRoute(send("PATCH", revision, body, account), params(stepId));
const discard = (stepId: string, revision: string) => discardRoute(send("DELETE", revision), params(stepId));
const failure = async (response: Response) => ({ status: response.status, code: (await response.json()).error.code });
const editor = (account: string) => {
  f.scope(account);
  shareProject("runner", "p", [[account, "editor"]]);
  fileRecipe(f.scope(), f.id, "p", undefined, f.basis());
};

it.each(["run_all", "single"] as const)("saves the next change from the version that was read before the run (%s)", async (kind) => {
  expect((await f.settle((await f.start()).id)).outcome).toBe("completed");
  f.edit(f.first, 2);
  const seen = f.facts();
  const run = kind === "run_all" ? await f.start() : await startSingleRun(f.scope(), f.id, f.first, f.basis());
  expect((await f.settle(run.id)).outcome).toBe("completed");
  // What the run did shows: the change counts now and nothing waits.
  expect(f.step(f.first)).toMatchObject({ parameters: { sql: sqlOf(2) }, proposedParameters: null });
  const saved = await patch(f.first, seen.editRevision!, { parameters: { sql: sqlOf(3), name: "first" } });
  expect(saved.status).toBe(200);
  expect(f.step(f.first)).toMatchObject({ parameters: { sql: sqlOf(2) }, proposedParameters: { sql: sqlOf(3) } });
});

it("does not say that the runner changed the workflow, while other runs learn that the definition moved", async () => {
  expect((await f.settle((await f.start()).id)).outcome).toBe("completed");
  editor("editor");
  f.edit(f.first, 2);
  const seen = f.facts();
  expect((await f.settle((await f.start("editor")).id)).outcome).toBe("completed");
  expect(f.step(f.first).proposedParameters).toBeNull();
  const { executableRevision, ...now } = f.facts(), { executableRevision: before, ...then } = seen;
  expect(now).toEqual(then);
  expect(executableRevision).not.toBe(before);
});

it("saves a change that is on its way when the run ends", async () => {
  expect((await f.settle((await f.start()).id)).outcome).toBe("completed");
  f.edit(f.first, 2);
  const seen = f.facts(), held = f.hold(), run = await f.start();
  await held.reached();
  // The save has been checked against its version once and is being
  // validated when the run publishes.
  const real = reads.stepReads;
  vi.spyOn(reads, "stepReads").mockImplementationOnce(async (...input) => {
    held.release();
    await f.settle(run.id);
    expect(f.step(f.first).proposedParameters).toBeNull();
    return real(...input);
  });
  const saved = await patch(f.first, seen.editRevision!, { parameters: { sql: sqlOf(3), name: "first" } });
  expect(saved.status).toBe(200);
  expect(f.step(f.first)).toMatchObject({ parameters: { sql: sqlOf(2) }, proposedParameters: { sql: sqlOf(3) } });
});

it.each(["before", "during", "after"] as const)("refuses the next change when somebody else changed the workflow %s the run", async (when) => {
  expect((await f.settle((await f.start()).id)).outcome).toBe("completed");
  editor("other");
  f.edit(f.first, 2);
  const seen = f.facts();
  const theirs = async () => expect((await renameRoute(send("PATCH", f.facts().editRevision!, { name: "Theirs" }, "other"), params(f.first))).status).toBe(200);
  if (when === "before") await theirs();
  const held = f.hold(), run = await f.start();
  await held.reached();
  if (when === "during") await theirs();
  held.release();
  expect((await f.settle(run.id)).outcome).toBe("completed");
  if (when === "after") await theirs();
  const before = { facts: f.facts(), step: f.step(f.first) };
  const refused = await patch(f.first, seen.editRevision!, { parameters: { sql: sqlOf(3), name: "first" } });
  expect(await refused.json()).toEqual({ error: { code: "stale_revision", message: "This item has changed. Reload it before trying again." } });
  expect({ facts: f.facts(), step: f.step(f.first) }).toEqual(before);
  expect(f.facts().lastChangedBy).toBe("other");
  expect(f.db().prepare("SELECT name FROM recipes WHERE id = ?").get(f.id)).toEqual({ name: "Theirs" });
});

it("tells a program that the change it wants to discard counts already, and does nothing", async () => {
  expect((await f.settle((await f.start()).id)).outcome).toBe("completed");
  f.edit(f.first, 2);
  const seen = f.facts();
  expect((await f.settle((await f.start()).id)).outcome).toBe("completed");
  const before = { facts: f.facts(), step: f.step(f.first), table: getTableByName("first") };
  expect(await failure(await discard(f.first, seen.editRevision!))).toEqual({ status: 409, code: "no_pending_edit" });
  expect({ facts: f.facts(), step: f.step(f.first), table: getTableByName("first") }).toEqual(before);
  // One that does wait is discarded from the same version as ever.
  f.edit(f.first, 3);
  expect(await (await discard(f.first, f.facts().editRevision!)).json()).toMatchObject({ discarded: true });
  expect(f.step(f.first).proposedParameters).toBeNull();
});

it("starts an edit without settings from the ones that wait, before the run and after it", async () => {
  expect((await f.settle((await f.start()).id)).outcome).toBe("completed");
  f.edit(f.first, 2, { captured: "second layer" });
  const waiting = f.step(f.first), seen = f.facts();
  const early = await patch(f.first, seen.editRevision!, {});
  expect(early.status).toBe(200);
  expect(f.step(f.first)).toMatchObject({ proposedParameters: waiting.proposedParameters, proposedOrigin: waiting.proposedOrigin });
  expect((await f.settle((await f.start()).id)).outcome).toBe("completed");
  const late = await patch(f.first, f.facts().editRevision!, {});
  expect(late.status).toBe(200);
  expect(f.step(f.first)).toMatchObject({ parameters: waiting.proposedParameters, origin: waiting.proposedOrigin, proposedParameters: null });
});

it("keeps where the waiting settings came from when they are sent again, before the run and after it", async () => {
  expect((await f.settle((await f.start()).id)).outcome).toBe("completed");
  f.edit(f.first, 2, { captured: "second layer" });
  const again = { parameters: { sql: sqlOf(2), name: "first" } };
  expect((await patch(f.first, f.facts().editRevision!, again)).status).toBe(200);
  expect(f.step(f.first)).toMatchObject({ proposedParameters: { sql: sqlOf(2) }, proposedOrigin: { captured: "second layer" } });
  expect((await f.settle((await f.start()).id)).outcome).toBe("completed");
  expect((await patch(f.first, f.facts().editRevision!, again)).status).toBe(200);
  expect(f.step(f.first)).toMatchObject({ parameters: { sql: sqlOf(2) }, origin: { captured: "second layer" }, proposedParameters: null });
  // SQL written by hand still comes from no layer.
  editStep(f.scope(), f.first, { sql: sqlOf(9), name: "first" }, undefined, undefined, f.basis());
  expect(f.step(f.first)).toMatchObject({ proposedParameters: { sql: sqlOf(9) }, proposedOrigin: null });
  renameRecipe(f.scope(), f.id, "Still saved", undefined, f.basis());
});
