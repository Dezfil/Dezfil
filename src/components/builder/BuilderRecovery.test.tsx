import { afterEach, expect, it, vi } from "vitest";
import type { MapWithLayers } from "@/lib/metadata/maps";
import { BuilderGone, readBuilderRecovery } from "./BuilderRecovery";
import { BuilderDrafts } from "./builder-drafts";
afterEach(() => vi.unstubAllGlobals());

it("a failed reload changes no held draft and a successful read submits nothing", async () => {
  const saved = { id: "map", editRevision: "seen", layers: [{ id: "a", sql: "old" }] } as unknown as MapWithLayers;
  const drafts = new BuilderDrafts(); drafts.layer("a", () => ({ sql: "keep me" }));
  const request = vi.fn().mockResolvedValueOnce(Response.json({ error: { code: "internal_error", message: "Failed" } }, { status: 500 }))
    .mockResolvedValueOnce(Response.json({ ...saved, editRevision: "current", layers: [] }));
  vi.stubGlobal("fetch", request);
  await expect(readBuilderRecovery("map")).rejects.toThrow();
  expect(drafts.apply(saved).layers[0].sql).toBe("keep me");
  expect((await readBuilderRecovery("map")).map).toMatchObject({ editRevision: "current" });
  expect(request.mock.calls.every(([, init]) => !init.method)).toBe(true);
});

it("tells a map out of reach from a read that failed", async () => {
  const answers = (status: number) => vi.stubGlobal("fetch", vi.fn(async () => Response.json({ error: { code: "x", message: "No" } }, { status })));
  for (const status of [403, 404]) { answers(status); await expect(readBuilderRecovery("map")).rejects.toBeInstanceOf(BuilderGone); }
  answers(500);
  await expect(readBuilderRecovery("map")).rejects.not.toBeInstanceOf(BuilderGone);
});
