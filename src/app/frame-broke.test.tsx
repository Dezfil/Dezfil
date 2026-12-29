import { Children, isValidElement, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mountForm } from "@/components/testing/field-host";
import { rootDress } from "@/components/root-dress";
import FrameBroke from "./global-error";

/**
 * The card where the frame broke, in the browser: the theme and the look come
 * back on the new document, and the address says which card it is.
 */

// The host has no head for the title.
vi.mock("./document", () => ({ DezfilDocument: ({ children }: { children: ReactNode }) =>
  <div>{Children.toArray(children).filter((child) => !isValidElement(child) || child.type !== "title")}</div> }));

afterEach(() => vi.unstubAllGlobals());
const root = (attributes: Record<string, string>, remembered: string | null | Error = null) => {
  vi.stubGlobal("document", { documentElement: { attributes: Object.entries(attributes).map(([name, value]) => ({ name, value })) } });
  vi.stubGlobal("localStorage", { getItem: (key: string) => {
    if (remembered instanceof Error) throw remembered;
    return key === "dezfil-theme" ? remembered : null;
  } });
  return rootDress();
};

describe("what the root wore", () => {
  it.each([
    ["its theme and its look, and nothing else", root({ lang: "en", class: "fonts", "data-theme": "dark", "data-look-contrast": "more" }), [["data-theme", "dark"], ["data-look-contrast", "more"]]],
    ["the theme this browser remembers, where the root had none yet", root({ lang: "en" }, "dark"), [["data-theme", "dark"]]],
    ["light, as nothing", root({ lang: "en" }, "light"), []],
    ["light where nothing can be remembered", root({}, new Error("denied")), []],
  ])("%s", (_what, dress, worn) => {
    expect(dress).toEqual(worn);
  });
});

describe("the document that takes its place", () => {
  let form: ReturnType<typeof mountForm>;
  beforeEach(() => { form = mountForm(); });
  afterEach(() => form.unmount());
  const open = async (pathname: string) => {
    Object.assign(window, { location: { pathname, reload: vi.fn() } });
    vi.stubGlobal("localStorage", { getItem: () => "dark" });
    await form.render(<FrameBroke error={new Error("Boom")} />);
  };

  it("has the theme back, and the card of the page one was on", async () => {
    await open("/maps/m1");
    expect(form.document.documentElement.getAttribute("data-theme")).toBe("dark");
    expect(form.one("h1").textContent).toBe("This map stopped working");
    expect(form.one("a").getAttribute("href")).toBe("/maps");
    expect(form.one("details").textContent).toBe("Technical detailBoom");
  });

  it("tells who reads a published map nothing technical", async () => {
    await open("/v/tok");
    expect(form.main.textContent).toBe("This map stopped workingReload to try again.Reload");
    expect(form.all("details")).toEqual([]);
  });
});
