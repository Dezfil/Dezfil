import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DOCS_SITE_URL, PAUSE_STEPS_URL } from "@/lib/docs-site";
import { pauseNotice } from "./pause-notice";

/** What a signed-in person is told while published maps are paused. */
beforeEach(() => {
  vi.stubEnv("DEZFIL_PAUSE_PUBLIC_ACCESS", "1");
  for (const name of ["DEZFIL_PAUSE_NOTE", "DEZFIL_PAUSE_LINK", "DEZFIL_PAUSE_LINK_TEXT"]) vi.stubEnv(name, undefined);
});
afterEach(() => vi.unstubAllEnvs());

const OWN = "Visitors see “Map unavailable” until the pause is lifted.";
const MEMBER = { sentence: "Visitors see “Map unavailable” until the person who runs this server lifts the pause.", link: null };

describe("the notice of a pause", () => {
  it("is none while public access is open, whatever the operator wrote", () => {
    vi.stubEnv("DEZFIL_PAUSE_PUBLIC_ACCESS", "off");
    vi.stubEnv("DEZFIL_PAUSE_NOTE", "Checking.");
    expect([pauseNotice(true), pauseNotice(false)]).toEqual([null, null]);
  });

  it("leads an admin to the steps that lift it, at a heading the repository carries", () => {
    expect(pauseNotice(true)).toEqual({ sentence: OWN, link: { label: "How to lift the pause", href: PAUSE_STEPS_URL } });
    const [page, anchor] = PAUSE_STEPS_URL.slice(DOCS_SITE_URL.length).split("/#");
    const headings = readFileSync(path.join(process.cwd(), "docs", `${page}.md`), "utf8").match(/^#+ .*$/gm)!
      .map(line => line.replace(/^#+ /, "").toLowerCase().replace(/[^a-z0-9 -]/g, "").replace(/ /g, "-"));
    expect(headings).toContain(anchor);
  });

  it("says the operator's sentence and link to an admin, and neither to anyone else", () => {
    vi.stubEnv("DEZFIL_PAUSE_NOTE", "  We are checking\n this server after a move. ");
    vi.stubEnv("DEZFIL_PAUSE_LINK", "https://status.example.test/maps?of=us");
    vi.stubEnv("DEZFIL_PAUSE_LINK_TEXT", "The status page");
    expect(pauseNotice(true)).toEqual({ sentence: "We are checking this server after a move.",
      link: { label: "The status page", href: "https://status.example.test/maps?of=us" } });
    expect(pauseNotice(false)).toEqual(MEMBER);
  });

  it.each(["", " ", "/account", "status.example.test", "javascript:alert(1)", "data:text/html,x", "https://ada:secret@status.example.test/", "http://status.example.test/"])(
    "keeps the built-in link where the variable names no page to send a browser to: %j", link => {
      vi.stubEnv("DEZFIL_PAUSE_LINK", link);
      vi.stubEnv("DEZFIL_PAUSE_LINK_TEXT", "The status page");
      expect(pauseNotice(true)!.link).toEqual({ label: "How to lift the pause", href: PAUSE_STEPS_URL });
    });
});
