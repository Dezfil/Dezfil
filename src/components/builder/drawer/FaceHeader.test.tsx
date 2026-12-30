import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { FaceHeader } from "./FaceHeader";

/** The header is a path of segments, never a tab strip. The
 * browser measurements live in e2e/pane-replacement.spec.ts; this holds
 * the markup facts the measurements rest on. */
describe("the face header's segments", () => {
  it("with a way back, the return is the word Tools and the name is a heading", () => {
    const html = renderToStaticMarkup(
      <FaceHeader title="Buffer" onBack={() => {}} onDismiss={() => {}} />,
    );
    // The return keeps its accessible name and gains its visible word.
    expect(html).toMatch(/<button[^>]*aria-label="Back to the tools"[^>]*>(?:<[^>]+>)*Tools/);
    expect(html).toMatch(/<h3[^>]*>(?:<[^>]+>)*Buffer/);
    // A path, not tabs: nothing here claims to switch panels.
    expect(html).not.toContain('role="tab');
    // The return comes before the name in reading order.
    expect(html.indexOf("Back to the tools")).toBeLessThan(html.indexOf(">Buffer<"));
  });

  it("the return has an arrow before its word, no part of its name", () => {
    const html = renderToStaticMarkup(
      <FaceHeader title="Buffer" onBack={() => {}} onDismiss={() => {}} />,
    );
    const back = html.slice(html.indexOf("<button"), html.indexOf("</button>"));
    expect(back).toMatch(/<svg[^>]*aria-hidden="true"/);
    expect(back.indexOf("<svg")).toBeLessThan(back.indexOf("Tools"));
  });

  it("without a way back, the single segment is the face's own name", () => {
    const html = renderToStaticMarkup(
      <FaceHeader
        title="Assistant"
        onDismiss={() => {}}
        dismissLabel="Close assistant"
        drawerDismiss={false}
      />,
    );
    expect(html).not.toContain("Back to the tools");
    expect(html).not.toContain(">Tools<");
    expect(html).toMatch(/<h3[^>]*>(?:<[^>]+>)*Assistant/);
    expect(html).toContain('aria-label="Close assistant"');
    expect(html).not.toContain("data-drawer-dismiss");
  });

  it("puts a face's own action at the right, just before the dismissal, and not beside the title", () => {
    const html = renderToStaticMarkup(
      <FaceHeader title="Assistant" onDismiss={() => {}} actions={<button data-own />} />,
    );
    const ends = html.slice(html.indexOf("data-face-actions"));
    expect(html.indexOf("data-own")).toBeGreaterThan(html.indexOf("data-face-actions"));
    expect(ends.indexOf("data-own")).toBeLessThan(ends.indexOf("Close the drawer"));
  });
});

describe("the assistant's title", () => {
  it.each([[0], [1]])("is the segment the tools' faces have, with %i turns in the conversation", (turns) => {
    const html = renderToStaticMarkup(
      <FaceHeader title="Assistant" onDismiss={() => {}} actions={turns ? <button data-own /> : undefined} />,
    );
    const tools = renderToStaticMarkup(<FaceHeader title="Tools" onDismiss={() => {}} />);
    const shape = (of: string) => of.match(/<h3[^>]*>/)![0];
    expect(shape(html)).toBe(shape(tools));
    expect(html).toMatch(/data-face-name="true">Assistant</);
  });
});

describe("the tool's glyph before its name", () => {
  it("draws the operation's mark inside the heading, before the word, hidden from assistive technology", () => {
    const html = renderToStaticMarkup(
      <FaceHeader
        title="Buffer"
        mark={{ symbol: "buffer", group: "Proximity" }}
        onBack={() => {}}
        onDismiss={() => {}}
      />,
    );
    const heading = html.slice(html.indexOf("<h3"), html.indexOf("</h3>"));
    expect(heading).toMatch(/data-face-glyph[^>]*aria-hidden="true"|aria-hidden="true"[^>]*data-face-glyph/);
    expect(heading).toContain('data-grp="Proximity"');
    // The two-tone set's grid, the catalog's own drawing.
    expect(heading).toContain('viewBox="0 0 40 40"');
    expect(heading.indexOf("data-face-glyph")).toBeLessThan(heading.indexOf("Buffer"));
  });

  it("draws none where no mark is given", () => {
    const html = renderToStaticMarkup(
      <FaceHeader title="Tools" onDismiss={() => {}} />,
    );
    expect(html).not.toContain("data-face-glyph");
  });
});

describe("the drawing of the button that brings a pane up", () => {
  it("stands before the pane's name and is no part of it", () => {
    const html = renderToStaticMarkup(
      <FaceHeader title="Assistant" emblem={<svg data-drawing />} onDismiss={() => {}} />,
    );
    const heading = html.slice(html.indexOf("<h3"), html.indexOf("</h3>"));
    expect(heading).toMatch(/<span[^>]*aria-hidden="true"[^>]*><svg data-drawing/);
    expect(heading.indexOf("data-drawing")).toBeLessThan(heading.indexOf("Assistant"));
  });
});
