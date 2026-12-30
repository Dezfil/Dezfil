import { afterEach, expect, it, vi } from "vitest";
import type { MapWithLayers } from "@/lib/metadata/maps";
import { BuilderGone, readBuilderRecovery } from "./BuilderRecovery";
import { BuilderDrafts } from "./builder-drafts";
afterEach(() => vi.unstubAllGlobals());

it("a failed reload changes no held draft and a successful read submits nothing", async () => {
  const saved = { id: "map", editRevision: "seen", layers: [{ id: "a", sql: "old" }] } as unknown as MapWithLayers;
  const drafts = new BuilderDrafts(); drafts.layer("a", () => ({ sql: "keep me" }));
  const answers = [Response.json({ error: { code: "internal_error", message: "Failed" } }, { status: 500 }), Response.json({ ...saved, editRevision: "current", layers: [] })];
  const request = vi.fn<typeof fetch>(async (path) => String(path).endsWith("/history") ? Response.json({ canUndo: false, canRedo: false }) : answers.shift()!);
  vi.stubGlobal("fetch", request);
  await expect(readBuilderRecovery("map")).rejects.toThrow();
  expect(drafts.apply(saved).layers[0].sql).toBe("keep me");
  expect((await readBuilderRecovery("map")).map).toMatchObject({ editRevision: "current" });
  expect(request.mock.calls.every(([, init]) => !init?.method)).toBe(true);
});

it("asks for the drawings only once it has the history, which is what they are then known to show", async () => {
  const sent: string[] = [], history = Promise.withResolvers<void>();
  const facts = { canUndo: true, canRedo: false, editRevision: "current" };
  let stood = "current";
  vi.stubGlobal("fetch", async (path: string) => {
    sent.push(path);
    if (path === "/api/maps/map") return Response.json({ id: "map", editRevision: stood, layers: [{ id: "a" }] });
    if (path === "/api/maps/map/history") { await history.promise; return Response.json(facts); }
    return Response.json({ layerId: "a", ok: true });
  });
  const reading = readBuilderRecovery("map");
  await new Promise((go) => setTimeout(go, 20));
  expect(sent).toEqual(["/api/maps/map", "/api/maps/map/history"]);
  history.resolve();
  expect((await reading).history).toEqual(facts);
  expect(sent).toHaveLength(3);
  // The history of another revision than the map's tells nothing of its drawings.
  stood = "newer";
  expect((await readBuilderRecovery("map")).history).toBeNull();
});

it("tells a map out of reach from a read that failed", async () => {
  const answers = (status: number) => vi.stubGlobal("fetch", vi.fn(async () => Response.json({ error: { code: "x", message: "No" } }, { status })));
  for (const status of [403, 404]) { answers(status); await expect(readBuilderRecovery("map")).rejects.toBeInstanceOf(BuilderGone); }
  answers(500);
  await expect(readBuilderRecovery("map")).rejects.not.toBeInstanceOf(BuilderGone);
});
