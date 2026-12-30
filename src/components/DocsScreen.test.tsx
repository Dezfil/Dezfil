import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { buildOpenApiDocument } from "@/lib/api/openapi";
import { PERMISSIONS, REFERENCE_EXCEPTIONS, REFERENCE_LEAD } from "@/lib/api/reference-intro";
import { DocsScreen } from "./DocsScreen";

const doc = buildOpenApiDocument() as unknown as {
  info: { description: string }; tags: { name: string }[]; paths: Record<string, Record<string, { tags?: string[] }>>;
};
/** Every call somebody wrote down; HEAD and OPTIONS answer for each by themselves. */
const calls = Object.entries(doc.paths).flatMap(([path, methods]) =>
  Object.entries(methods).filter(([method]) => !["head", "options"].includes(method)).map(([method, call]) => ({ said: `${method.toUpperCase()} ${path}`, family: call.tags?.[0] })));
const html = renderToStaticMarkup(<DocsScreen />);

describe("the calls on the API page", () => {
  it("are all the calls of the description", () => {
    const shown = [...html.matchAll(/>([A-Z]+)<\/span><code[^>]*>(\/api\/[^<]*)<\/code>/g)].map(([, method, path]) => `${method} ${path}`);
    expect(shown).toHaveLength(calls.length);
    expect([...shown].sort()).toEqual(calls.map(call => call.said).sort());
  });

  it("belong to a family the description introduces, whichever they are", () => {
    const introduced = doc.tags.map(tag => tag.name);
    expect(calls.filter(call => !introduced.includes(call.family!)).map(call => call.said)).toEqual([]);
    expect(introduced.filter(name => !calls.some(call => call.family === name))).toEqual([]);
  });
});

describe("the words before them", () => {
  it("are two sentences, the table and its exceptions, and the long text stays with the description", () => {
    const words = html.replace(/<h2[\s\S]*$/, "").replace(/<[^>]*>/g, "|").replace(/\|+/g, "|");
    expect(words.startsWith([
      "|API reference", REFERENCE_LEAD, "Who may do what", "Viewer", "Editor", "Owner",
      ...PERMISSIONS.flatMap(row => [row.act, ...[row.viewer, row.editor, row.owner].map(yes => yes ? "Yes" : "No")]),
      REFERENCE_EXCEPTIONS, "OpenAPI description (JSON)",
    ].join("|"))).toBe(true);
    expect(html).not.toContain("Every capability the UI offers");
    expect(doc.info.description).toContain("Every capability the UI offers");
  });

  it("name every cell of the table by its row and its column", () => {
    const table = html.match(/<table[\s\S]*?<\/table>/)![0];
    expect(table.match(/<th scope="col">/g)).toHaveLength(4);
    expect(table.match(/<th scope="row">/g)).toHaveLength(PERMISSIONS.length);
  });
});
