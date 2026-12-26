import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it } from "vitest";
import { installDomHost, type HostElement } from "../testing/dom-host";
import { TabPanel } from "./Tabs";

let host: ReturnType<typeof installDomHost>;
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  host = installDomHost();
  const main = host.document.createElement("main");
  host.document.body.appendChild(main);
  root = createRoot(main as unknown as Element);
});
afterEach(() => {
  act(() => root.unmount());
  host.uninstall();
});

it("a panel starts at its top when another tab opens, and keeps its place while the same one stays", () => {
  const show = (value: string, words: string) => act(() => root.render(<TabPanel group="g" value={value}>{words}</TabPanel>));
  show("layers", "Layers");
  const panel = host.document.querySelector('[role="tabpanel"]') as HostElement & { scrollTop: number };
  panel.scrollTop = 300;
  show("layers", "Layers, and one more");
  expect(panel.scrollTop).toBe(300);
  show("basemap", "Basemap");
  // The same element holds the next tab, which is why it would keep the place.
  expect(host.document.querySelector('[role="tabpanel"]')).toBe(panel);
  expect(panel.scrollTop).toBe(0);
});
