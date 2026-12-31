import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import type { MapWithLayers } from "@/lib/metadata/maps";
import { SignedIn } from "../sharing/signed-in";
import { WidgetsTabHost as WidgetsTab } from "../testing/widgets-tab";

/**
 * Whether widgets go out with the published map is the map owner's to
 * choose. Everyone else who edits the map sees the choice and whose it is.
 */
vi.mock("../widgets/SortableCards", () => ({ SortableCards: () => null }));

const LENA = { name: "Lena Vogel", sqlName: "lena_vogel" };
const map = { id: "m", name: "Collisions", layers: [], widgets: [], widgetsPublished: true, owner: LENA } as unknown as MapWithLayers;
const tab = (me: typeof LENA) => renderToStaticMarkup(
  <SignedIn account={me}><WidgetsTab map={map} onChange={() => {}} onPublishedToggle={() => {}} /></SignedIn>);
const toggle = (html: string) => /<input[^>]*role="switch"[^>]*>/.exec(html)![0];

it("is a switch for the map's owner", () => {
  const html = tab(LENA);
  expect(toggle(html)).not.toContain("disabled");
  expect(html).not.toContain("can change this");
});

it("shows the choice to anyone else, held, with whose it is", () => {
  const html = tab({ name: "Jonas Weber", sqlName: "jonas_weber" });
  expect(toggle(html)).toContain("disabled");
  expect(toggle(html)).toContain("checked");
  expect(html).toContain("Only Lena can change this.");
});
