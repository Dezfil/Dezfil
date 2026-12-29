import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { MapWithLayers } from "@/lib/metadata/maps";
import { cssBlocks } from "../testing/css-rules";
import { AddLayerTrigger } from "./add-layer/AddLayerCatalog";
import { PublishDoor } from "./PublishDoor";

/** On a map without a layer the filled button is Add layer, not Publish. */
const map = (layers: number, published = false) =>
  ({ id: "m1", name: "Stations", published, layers: Array.from({ length: layers }, (_, i) => ({ id: `l${i}` })) }) as unknown as MapWithLayers;
const publish = (of: MapWithLayers) => renderToStaticMarkup(<PublishDoor map={of} onChange={() => {}} />);
const rule = (file: string, selector: string) =>
  cssBlocks(readFileSync(file, "utf8")).find((block) => block.selector === selector)?.body ?? "";

describe("the first step on an empty map", () => {
  it.each([
    [0, true],
    [1, false],
    [3, false],
  ])("with %i layers, the plain Publish: %s", (layers, plain) => {
    const html = publish(map(layers));
    expect(html.includes("data-no-layers")).toBe(plain);
    // It can be pressed either way.
    expect(html).toMatch(/<button[^>]*>Publish<\/button>/);
    expect(html).not.toContain("disabled");
  });

  it("marks Add layer as the first step only when told", () => {
    expect(renderToStaticMarkup(<AddLayerTrigger onOpen={() => {}} first />)).toContain("data-first");
    expect(renderToStaticMarkup(<AddLayerTrigger onOpen={() => {}} />)).not.toContain("data-first");
  });

  it("fills the one with the accent and takes it from the other", () => {
    expect(rule("src/components/builder/add-layer/AddLayerCatalog.module.css", ".trigger[data-first]")).toContain("background: var(--accent);");
    const plain = rule("src/components/builder/PublishDoor.module.css", '.door[data-no-layers] [data-published="false"]');
    expect(plain).toContain("color: var(--fg);");
    expect(plain).not.toContain("--accent");
  });
});
