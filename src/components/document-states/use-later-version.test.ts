import { afterEach, beforeEach, expect, it, vi } from "vitest";
vi.mock("react", async (original) => ({ ...await original<object>(), ...(await import("../workflow-canvas/hook-harness")).hookReact }));
import type { LastChange } from "../sharing/LastChanged";
import { DocumentSequence } from "../document-sequence";
import { HookHarness } from "../workflow-canvas/hook-harness";
import { useLaterVersion } from "./use-later-version";

/** Who saved the newer version: only the last question's answer counts for
 * the version a reload would bring. */

const by = (name: string) => ({ lastChangedAt: `2026-12-28T10:00:00Z ${name}`, lastChangedBy: { name, sqlName: name.toLowerCase() } });
let answers: { ok: (name: string) => void; fail: () => void }[];
let h: HookHarness<ReturnType<typeof useLaterVersion>>;
const settle = async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); h.render(); };
const nameIn = (change: LastChange | null | undefined) => change && (change.lastChangedBy as { name: string }).name;
const names = () => [nameIn(h.value.later), nameIn(h.value.known)];

beforeEach(async () => {
  answers = [];
  const read = () => new Promise<LastChange>((resolve, reject) => answers.push({
    ok: (name) => resolve(by(name)), fail: () => reject(new Error("cut")),
  }));
  const sequence = new DocumentSequence("w");
  h = new HookHarness(() => useLaterVersion(sequence, true, read));
});
afterEach(() => { h.unmount(); });

it("asks once when a save is refused, and again when the person means to reload", async () => {
  expect(answers).toHaveLength(1);
  expect(h.value.later).toBeUndefined();
  answers[0].ok("Jonas"); await settle();
  expect(names()).toEqual(["Jonas", "Jonas"]);
  h.value.askLater(); answers[1].ok("Ilse"); await settle();
  expect(names()).toEqual(["Ilse", "Ilse"]);
});

it("keeps the newer answer when an older one comes after it", async () => {
  h.value.askLater();
  answers[1].ok("Ilse"); await settle();
  answers[0].ok("Jonas"); await settle();
  expect(names()).toEqual(["Ilse", "Ilse"]);
});

it("names nobody for the reload when the last question got no answer, and an older failure takes nothing away", async () => {
  answers[0].ok("Jonas"); await settle();
  h.value.askLater(); h.value.askLater();
  answers[1].fail(); await settle();
  expect(names()).toEqual(["Jonas", "Jonas"]);
  answers[2].fail(); await settle();
  expect(names()).toEqual([null, "Jonas"]);
});
