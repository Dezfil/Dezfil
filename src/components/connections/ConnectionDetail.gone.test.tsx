import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { installDomHost, type HostElement } from "../testing/dom-host";
import { ConnectionDetail } from "./ConnectionDetail";

/** The page of a connection that is not there any more says so and leads to
 * the others. Reading it once more could not help, so that is not offered; a
 * list that could not be read still is. */

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }), usePathname: () => "/connections/c1" }));
vi.mock("next/link", () => ({ default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a> }));
vi.mock("@/components/AddDataDialog", () => ({ AddDataDialog: () => null }));

let host: ReturnType<typeof installDomHost>, root: ReturnType<typeof createRoot>, container: HostElement;
beforeEach(() => {
  host = installDomHost();
  container = host.document.body.appendChild(host.document.createElement("div"));
  root = createRoot(container as unknown as Element);
});
afterEach(async () => { await act(async () => root.unmount()); host.uninstall(); vi.unstubAllGlobals(); });
async function open(connections: () => Response) {
  vi.stubGlobal("fetch", vi.fn(async (input: string) => String(input) === "/api/connections/postgis" ? connections() : Response.json({})));
  await act(async () => root.render(<ConnectionDetail id="c1" />));
  for (let i = 0; i < 6; i += 1) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
}

it("says that the connection is no longer available, and leads back to the others", async () => {
  await open(() => Response.json([]));
  expect(container.querySelector("h1")!.textContent).toBe("This connection is no longer available");
  expect(container.querySelectorAll("a").map((a) => [a.textContent, a.getAttribute("href")])).toEqual([["Go to Connections", "/connections"]]);
  expect(container.querySelectorAll("button")).toHaveLength(0);
});

it("offers another try where the list could not be read", async () => {
  await open(() => Response.json({ error: { code: "internal", message: "No." } }, { status: 500 }));
  expect(container.querySelectorAll("button").map((button) => button.textContent)).toEqual(["Try again"]);
});
