import { expect, it } from "vitest";
import type { TemplateList } from "@/lib/templates/card";
import { forgetTemplatesForTests, rememberedTemplates, rememberTemplates, standingTemplates } from "./list-memory";

const list = (state: string, ids: string[]) =>
  ({ templates: ids.map((id) => ({ id })), catalogue: { state }, downloads: { versions: 0, bytes: 0 } }) as unknown as TemplateList;

it("draws the refresh's answer, else what the server holds, else what was drawn last", () => {
  const seen = list("listed", ["a", "b"]), held = list("listed", ["a"]), fresh = list("listed", ["a", "c"]);
  expect(standingTemplates(null, null, null)).toBeNull();
  expect(standingTemplates(null, null, seen)).toBe(seen);
  expect(standingTemplates(held, null, seen)).toBe(held);
  expect(standingTemplates(held, fresh, seen)).toBe(fresh);
});

it("never lets a server that has just started shorten the list the person has seen", () => {
  const seen = list("listed", ["a", "b"]), started = list("not_read", ["a"]);
  expect(standingTemplates(started, null, seen)).toBe(seen);
  expect(standingTemplates(started, null, null)).toBe(started);
});

it("remembers the last list whose catalogue was read", () => {
  forgetTemplatesForTests();
  rememberTemplates(list("unreachable", ["a"]));
  expect(rememberedTemplates()).toBeNull();
  const seen = list("listed", ["a"]);
  rememberTemplates(seen);
  rememberTemplates(list("not_read", []));
  expect(rememberedTemplates()).toBe(seen);
});
