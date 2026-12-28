import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import gallery from "./gallery.module.css";
import { ListCount, ListHeading } from "./ListHeading";
import { cssRules } from "./testing/css-rules";

/**
 * What stands above a list keeps its place: the heading's button leaves its
 * room when it goes, the line has its room before its number comes, and the
 * count of a search stands in the toolbar, in a place of its own. Whether
 * the rules hold the pixels is a browser's to say; here is what they get.
 */

const draw = (node: React.ReactNode) => renderToStaticMarkup(node);
const rule = (selector: string) => cssRules("src/components/gallery.module.css").filter((r) => r.selector === selector).map((r) => r.body).join(";");

describe("the heading", () => {
  const action = { label: "New map", onClick: () => {} };

  it("puts its button out of sight and of reach, and keeps its room", () => {
    expect(draw(<ListHeading title="Maps" line={null} action={action} />)).not.toContain("data-away");
    expect(draw(<ListHeading title="Maps" line={null} action={{ ...action, away: true }} />)).toMatch(/<button[^>]* data-away="true"[^>]*>.*New map<\/button>/);
    expect(draw(<ListHeading title="Connections" line={null} action={{ label: "Add connection", href: "/connections/new", away: true }} />)).toMatch(/<a[^>]* data-away="true"/);
    // Hidden, not gone: a hidden button takes its room and no focus.
    expect(rule(".primary[data-away]").trim()).toBe("visibility: hidden;");
  });

  it("holds the line's row while its number is on its way, unread", () => {
    const row = `class="${gallery.subLine} ${gallery.oneRow}"`;
    expect(draw(<ListHeading title="Maps" line={null} holdLine />)).toContain(`<p ${row} aria-hidden="true">\u00a0</p>`);
    expect(draw(<ListHeading title="Maps" line="4 in Berlin" holdLine />)).toContain(`<p ${row}>4 in Berlin</p>`);
    // One row whatever the project's name, and no line where none is due.
    expect(rule(".oneRow")).toMatch(/white-space: nowrap/);
    expect(draw(<ListHeading title="Maps" line={null} />)).not.toContain("<p");
  });

  it("lets a page put the focus on its title, and changes nothing for the others", () => {
    expect(draw(<ListHeading title="Maps" titleRef={{ current: null }} line={null} />)).toContain('<h1 tabindex="-1">Maps</h1>');
    expect(draw(<ListHeading title="Maps" line={null} />)).toContain("<h1>Maps</h1>");
  });
});

describe("the count in the toolbar", () => {
  it("says what is left of what, none included, and nothing while everything is", () => {
    const place = `<span class="${gallery.count}" data-list-count="true">`;
    expect(draw(<ListCount left={0} held={4} />)).toBe(`${place}0 of 4 shown</span>`);
    expect(draw(<ListCount left={1} held={17} />)).toBe(`${place}1 of 17 shown</span>`);
    expect(draw(<ListCount left={4} held={4} />)).toBe(`${place}</span>`);
    expect(draw(<ListCount left={0} held={0} />)).toBe(`${place}</span>`);
  });

  it("has a place at least 92px wide", () => {
    expect(rule(".count")).toMatch(/min-width: 92px/);
  });
});
