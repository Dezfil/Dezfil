import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { OPERATIONS } from "@/lib/operations/catalog";
import type { DryRunGate, DryRunRequest } from "../builder/drawer/use-dry-run";
import { NodePanel } from "./NodePanel";
import type { NodeMember } from "./graph";

/**
 * The canvas's dry run binds like the run will: a node's parameters are
 * the workflow's, written in its SQL home with its declared outputs, so the
 * preview asks in the workflow's context rather than the caller's console.
 * On a workflow someone else owns, a plain name is then the home's dataset,
 * as the run reads it, not the caller's own of the same name.
 */

const asked = vi.hoisted(() => ({ request: undefined as DryRunRequest | null | undefined, gate: { state: "checking" } as DryRunGate }));
vi.mock("../builder/drawer/use-dry-run", async (original) => ({
  ...(await original<typeof import("../builder/drawer/use-dry-run")>()),
  useDryRun: (request: DryRunRequest | null) => {
    asked.request = request;
    return asked.gate;
  },
}));
const sql = { sql: "SELECT * FROM roads", name: "roads_out" };
vi.mock("./use-panel-draft", () => ({
  usePanelDraft: () => ({ values: sql, refusals: {}, set: vi.fn(), discard: vi.fn(), sent: sql, setInvalid: vi.fn() }),
}));
vi.mock("./RunSection", () => ({ RunSection: () => null }));
vi.mock("./OutputFacts", () => ({ OutputFacts: () => null }));

const member = {
  kind: "node", id: "s1", label: "SQL", group: null, symbol: "code", outputName: "roads_out",
  state: { word: "never run", tone: "muted", badge: null }, run: null, disclosure: "", ports: [], sql: true,
  step: {
    id: "s1", ordinal: 0, operation: "sql_step", parameters: sql, proposedParameters: null, output: null,
    condition: "never run", conditions: [], causes: [], reads: ["roads"],
  },
} as unknown as NodeMember;

describe("the node panel's dry run", () => {
  it("asks in the workflow's context", () => {
    renderToStaticMarkup(
      <NodePanel recipeId="w1" member={member} graph={{ members: [member], edges: [], presentSourceCount: 0 }}
        operations={OPERATIONS} tables={[]} onClose={() => {}} onRemove={() => {}} />,
    );
    expect(asked.request).toMatchObject({ operation: "sql_step", writtenIn: { kind: "workflow", id: "w1" } });
  });

  it("says what the step would make as the tool's own form does, and warns beside it", () => {
    const warning = "Positions may be off. “roads” came without a coordinate system, so WGS 84 was assumed.";
    const draw = (shapeType: string | null, warnings: string[] = []) => {
      asked.gate = { state: "ready", preview: { rowCount: 1204, shapeCount: 1204, shapeType, counts: "counted", geometry: "classified", geometryType: shapeType, warnings } };
      const html = renderToStaticMarkup(
        <NodePanel recipeId="w1" member={member} graph={{ members: [member], edges: [], presentSourceCount: 0 }}
          operations={OPERATIONS} tables={[]} onClose={() => {}} onRemove={() => {}} />,
      );
      asked.gate = { state: "checking" };
      return [...html.matchAll(/data-preview-(?:line|warning)[^>]*>([\s\S]*?)<\/p>/g)].map((p) => p[1]);
    };
    expect(draw("MULTIPOLYGON", [warning])).toEqual(["Makes <strong>1,204 polygons</strong>", warning]);
    expect(draw("POINT+POLYGON")).toEqual(["Makes <strong>1,204 shapes</strong>"]);
  });

  it("keeps the database's own words of a refusal behind Technical detail", () => {
    asked.gate = { state: "refused", message: 'There is no column called “nme” in what this query reads. Binder Error: Referenced column "nme" not found in FROM clause!' };
    const html = renderToStaticMarkup(
      <NodePanel recipeId="w1" member={member} graph={{ members: [member], edges: [], presentSourceCount: 0 }}
        operations={OPERATIONS} tables={[]} onClose={() => {}} onRemove={() => {}} />,
    );
    asked.gate = { state: "checking" };
    const [sight, behind] = html.split("data-preview-refusal")[1].split("<details");
    expect(sight).toContain("There is no column called “nme” in what this query reads.");
    expect(sight).not.toContain("Binder Error");
    expect(behind).toContain("Binder Error");
  });
});
