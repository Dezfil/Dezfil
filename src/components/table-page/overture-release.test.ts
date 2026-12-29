import { expect, it } from "vitest";
import { releaseLine, type ReleaseList } from "./overture-release";

const list = (latest: string, source: ReleaseList["source"] = "fresh"): ReleaseList => ({ latest, source });
const OUT = { text: "Release 2026-12-16.0 is out.", update: "2026-12-16.0" };
const LATEST = { text: "This is the latest release.", update: null };

it.each<[string, unknown, ReleaseList | null, ReturnType<typeof releaseLine>]>([
  ["a newer one is out", "2026-11-18.0", list("2026-12-16.0"), OUT],
  ["a newer one is known from before", "2026-11-18.0", list("2026-12-16.0", "earlier"), OUT],
  ["a newer one came with the server", "2026-11-18.0", list("2026-12-16.0", "built_in"), OUT],
  ["the tenth part comes after the ninth", "2026-12-16.9", list("2026-12-16.10"), { text: "Release 2026-12-16.10 is out.", update: "2026-12-16.10" }],
  ["it is the newest of a list just read", "2026-12-16.0", list("2026-12-16.0"), LATEST],
  ["it is the newest of an old list, which proves nothing", "2026-12-16.0", list("2026-12-16.0", "earlier"), null],
  ["it is newer than the list", "2026-12-16.0", list("2026-06-17.0", "built_in"), null],
  ["it is newer than even a fresh list", "2026-12-16.0", list("2026-11-18.0"), null],
  ["the list could not be read", "2026-12-16.0", null, null],
  ["the table names no release", undefined, list("2026-12-16.0"), null],
])("%s", (_, release, known, line) => {
  expect(releaseLine(release, known)).toEqual(line);
});
