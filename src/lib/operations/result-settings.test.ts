import { expect, it } from "vitest";
import { fileRecipe } from "@/lib/metadata/owned-projects";
import { shareProject } from "@/lib/test-support/sharing";
import { runBasisFixture } from "./run-basis-fixture";
import { readRecipe } from "./recipe-view";

/**
 * Two people run one workflow, each with results of their own. Once one of
 * them has run a changed step, its new settings count, and what the other one
 * made before is no longer up to date.
 */

const f = runBasisFixture();
const run = async (account?: string) => { expect((await f.settle((await f.start(account)).id)).outcome).toBe("completed"); };
const seen = async (account?: string) => (await readRecipe(f.scope(account), f.id)).steps
  .map(({ condition, step }) => [step.outputTableName, condition.primary, condition.causes.map(({ reason, tableName }) => [reason, tableName])]);
const share = () => {
  f.scope("editor");
  shareProject("runner", "p", [["editor", "editor"]]);
  fileRecipe(f.scope(), f.id, "p", undefined, f.basis());
};
const CURRENT = [["first", "current", []], ["second", "current", []]];

it("a result is out of date once somebody else ran the changed step, until its own person runs it again", async () => {
  await run();
  share();
  f.edit(f.first, 2);
  await run("editor");
  expect(await seen("editor")).toEqual(CURRENT);
  expect(await seen()).toEqual([
    ["first", "stale", [["settings_changed", "first"]]],
    ["second", "stale", [["upstream_stale", "first"]]],
  ]);
  expect((await readRecipe(f.scope(), f.id)).summary).toMatchObject({ status: "run_again", count: 2 });
  await run();
  expect(await seen()).toEqual(CURRENT);
});

it("a result stays up to date where somebody else ran the same settings, or only a change waits", async () => {
  await run();
  share();
  await run("editor");
  expect(await seen()).toEqual(CURRENT);
  f.edit(f.first, 2);
  expect(await seen()).toEqual(CURRENT);
});
