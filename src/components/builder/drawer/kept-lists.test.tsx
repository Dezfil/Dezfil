import { act, useEffect } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mountForm } from "@/components/testing/field-host";
import { useRecipes } from "./use-recipes";
import { useWorkspaceTables } from "./use-workspace-tables";

/** The lists a tool's form is filled in from outlive a reading that failed,
 * as after a run whose connection was lost. */

let form: ReturnType<typeof mountForm>;
beforeEach(() => { form = mountForm(); });
afterEach(() => { form.unmount(); vi.unstubAllGlobals(); });

type Seen = { tables: ReturnType<typeof useWorkspaceTables>; recipes: ReturnType<typeof useRecipes> };
function Lists({ hand }: { hand: (seen: Seen) => void }) {
  const tables = useWorkspaceTables(), recipes = useRecipes();
  useEffect(() => hand({ tables, recipes }));
  return null;
}

it("keeps the tables and the recipes it had when they cannot be read again", async () => {
  let up = true;
  vi.stubGlobal("fetch", vi.fn(async (path: string) => {
    if (!up) throw new TypeError("Failed to fetch");
    return Response.json(path === "/api/tables" ? [{ id: "t", name: "stations" }] : { recipes: [{ id: "r" }] });
  }));
  let seen!: Seen;
  await form.render(<Lists hand={(now) => { seen = now; }} />);
  await form.settle();
  up = false;
  await act(async () => { seen.tables.reload(); seen.recipes.reload(); });
  await form.settle();
  expect(seen.tables.tables?.map((table) => table.name)).toEqual(["stations"]);
  expect(seen.recipes.recipes?.map((recipe) => recipe.id)).toEqual(["r"]);
  expect([seen.tables.error, seen.recipes.error]).toEqual(["Failed to fetch", "Failed to fetch"]);
});

it("has an empty list, not none, when the first reading fails", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("Failed to fetch"); }));
  let seen!: Seen;
  await form.render(<Lists hand={(now) => { seen = now; }} />);
  await form.settle();
  expect(seen.tables.tables).toEqual([]);
  expect(seen.recipes.recipes).toEqual([]);
});
