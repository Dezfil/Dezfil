import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { EngineWords } from "./EngineWords";

/**
 * A failure in a line of a list, where no note stands: the sentence is in
 * sight, and the engine's own words are for whoever opens them.
 */
describe("a failure message with the engine's words", () => {
  const seen = (text: string) => {
    const html = renderToStaticMarkup(<EngineWords text={text} />);
    const [sight, behind = ""] = html.split("<details");
    return { sight: sight.replace(/<[^>]+>/g, ""), behind: behind.replace(/&quot;/g, '"') };
  };

  it("keeps the app's sentence in sight and the engine's words behind Technical detail", () => {
    const { sight, behind } = seen('It failed. Binder Error: Referenced column "nope" not found in FROM clause!');
    expect(sight.trim()).toBe("It failed.");
    expect(behind).toContain("Technical detail");
    expect(behind).toContain('Binder Error: Referenced column "nope" not found in FROM clause!');
  });

  it("leaves the app's own sentence as it is", () => {
    expect(renderToStaticMarkup(<EngineWords text="The query refers to an unknown table." />)).toBe("The query refers to an unknown table.");
  });
});
