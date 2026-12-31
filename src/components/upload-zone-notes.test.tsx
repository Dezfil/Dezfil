import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { UploadZone } from "./UploadZone";
import { HostElement } from "./testing/dom-host";
import { mountForm } from "./testing/field-host";
import type { UploadQueue } from "./use-upload-queue";

/**
 * Why a file was not taken stands under the zone, and in a low window that is
 * past the end of what is in view.
 */

const refused = (...names: string[]) => ({
  entries: names.map((name) => ({ id: name, name, state: "failed", progress: 0, error: "Unsupported file type." })),
  active: null, position: 1, skips: [],
}) as unknown as UploadQueue;
let form: ReturnType<typeof mountForm>, seen: string[];

beforeEach(() => {
  form = mountForm(); seen = [];
  Object.assign(HostElement.prototype, { scrollIntoView(this: HostElement, how: object) { seen.push(`${JSON.stringify(how)} ${this.textContent}`); } });
});
afterEach(() => { form.unmount(); vi.unstubAllGlobals(); });

it("brings the newest refusal into view, and moves nothing without one", async () => {
  await form.render(<UploadZone queue={refused()} />);
  expect(seen).toEqual([]);
  await form.render(<UploadZone queue={refused("a.xyz")} />);
  expect(seen).toEqual([expect.stringMatching(/"nearest".*a\.xyz/)]);
  await form.render(<UploadZone queue={refused("a.xyz")} />);
  expect(seen).toHaveLength(1);
  await form.render(<UploadZone queue={refused("a.xyz", "b.xyz")} />);
  expect(seen).toHaveLength(2);
  expect(seen[1]).toContain("b.xyz");
});
