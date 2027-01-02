import { act, useEffect, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mountForm } from "../testing/field-host";
import { BuilderOpening, MapOpening } from "./BuilderFallback";
import { MapReader } from "../reader/MapReader";

/**
 * What stands in a map's place until the map is there, over a server and a
 * clock the test holds.
 */

vi.mock("next/link", () => ({ default: ({ href, className, children }: { href: string; className?: string; children: React.ReactNode }) => <a href={href} className={className}>{children}</a> }));
vi.mock("../map/map-code", () => ({ loadMapCode: async () => {} }));
vi.mock("next/navigation", () => ({ usePathname: () => "/maps/m" }));

let form: ReturnType<typeof mountForm>;
const asked = vi.fn();
let answer: () => Response | Promise<Response>;
beforeEach(() => {
  vi.useFakeTimers();
  asked.mockClear();
  answer = () => Response.json({ id: "m" });
  vi.stubGlobal("fetch", (url: string, init?: RequestInit) => {
    asked(url);
    return new Promise<Response>((resolve, reject) => {
      init?.signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")));
      Promise.resolve().then(answer).then(resolve, reject);
    });
  });
  form = mountForm();
});
afterEach(() => {
  form.unmount();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const sign = () => form.all("[data-sign]").map((s) => s.getAttribute("data-sign"));
const alert = () => form.all('[role="alert"]').map((a) => a.textContent).join();
const detail = () => form.all("details").map((d) => d.textContent).join();
const refused = (status: number, code: string, message: string) => () => Response.json({ error: { code, message } }, { status });
const never = () => new Promise<Response>(() => undefined);

describe("while a map opens", () => {
  it("says nothing for a moment, then that it opens, politely", async () => {
    await form.render(<MapOpening read={{ status: "pending" }} onAgain={() => undefined} />);
    expect(sign()).toEqual([]);
    await wait(299);
    expect(sign()).toEqual([]);
    await wait(1);
    expect(sign()).toEqual(["loading"]);
    expect(form.one('[aria-live="polite"]').textContent).toBe("Opening the map…");
    expect(alert()).toBe("");
    // A phone hides the shell's bar and rail under the builder.
    expect(form.all("a").map((a) => [a.textContent, a.getAttribute("href")])).toEqual([[" Maps", "/maps"]]);
  });
});

/** The builder as this part of it sees it: a read that fails, and is made again. */
const reload = vi.fn();
let fails: (message: string) => void;
function Builder() {
  const [failed, setFailed] = useState<string | undefined>("What the read said.");
  useEffect(() => { fails = setFailed; }, []);
  return <BuilderOpening mapId="m" failed={failed} onAgain={() => { reload(); setFailed(undefined); }} />;
}

describe("a map that did not open in the builder", () => {
  beforeEach(() => reload.mockClear());

  it.each([
    ["no answer", () => Promise.reject(new TypeError("Failed to fetch")), "The server can’t be reached. Check your connection, then try again.", ""],
    ["busy", refused(503, "ingress_unavailable", "Not yet."), "The server is busy. Try again in a moment.", "Technical detailNot yet."],
    ["slow", refused(504, "query_timeout", "Too long."), "The server did not answer in time. Try again in a moment.", "Technical detailToo long."],
    ["a problem", refused(500, "internal", "The store is closed."), "Something went wrong on the server. Try again in a moment.", "Technical detailThe store is closed."],
  ] as [string, () => Response | Promise<Response>, string, string][])("says what happened: %s", async (_what, says, sentence, words) => {
    answer = says;
    await form.render(<Builder />);
    await wait(0);
    expect(asked.mock.calls).toEqual([["/api/maps/m"]]);
    expect(sign()).toEqual(["failed"]);
    expect(alert()).toBe(`This map didn’t open${sentence}`);
    expect(detail()).toBe(words);
    expect(reload).not.toHaveBeenCalled();
  });

  it("goes on saying that it opens while it learns why, and not for ever", async () => {
    answer = never;
    await form.render(<Builder />);
    await wait(300);
    expect(sign()).toEqual(["loading"]);
    await wait(9_700);
    expect(alert()).toBe("This map didn’t openThe server did not answer in time. Try again in a moment.");
    expect(detail()).toBe("Technical detailWhat the read said.");
  });

  it("opens the map again when the button is pressed, and shows at once that it does", async () => {
    answer = refused(500, "internal", "The store is closed.");
    await form.render(<Builder />);
    await wait(0);
    await form.press(form.button("Try again"));
    expect(reload).toHaveBeenCalledTimes(1);
    expect(sign()).toEqual(["loading"]);
    expect(form.document.activeElement?.getAttribute("tabindex")).toBe("-1");
  });

  it("opens it by itself, once, when the server has it after all", async () => {
    await form.render(<Builder />);
    await wait(0);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(alert()).toBe("");
    await act(async () => fails("It still would not open."));
    await wait(0);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(alert()).toBe("This map didn’t openSomething went wrong on the server. Try again in a moment.");
    expect(detail()).toBe("Technical detailIt still would not open.");
  });

  it("says that there is no such map, with the way back and nothing to try again", async () => {
    answer = refused(404, "not_found", "No map with id m.");
    await form.render(<Builder />);
    await wait(0);
    expect(alert()).toContain("Map not found");
    expect(form.all("button")).toEqual([]);
    expect(form.all("a").map((a) => [a.textContent, a.getAttribute("href")])).toEqual([["Go to Maps", "/maps"]]);
  });
});

describe("a map that did not open for who views it", () => {
  const open = () => form.render(<MapReader mapId="m" basemapUrl={null} basemapOverrideUrl={null} basemapOverrideAttribution={[]} basemaps={[]} />);

  it("says the same, and asks again on the button", async () => {
    answer = refused(500, "internal", "The store is closed.");
    await open();
    await wait(0);
    expect(alert()).toBe("This map didn’t openSomething went wrong on the server. Try again in a moment.");
    expect(detail()).toBe("Technical detailThe store is closed.");
    answer = never;
    await form.press(form.button("Try again"));
    expect(sign()).toEqual(["loading"]);
    expect(asked).toHaveBeenCalledTimes(2);
  });

  it("says that there is no such map", async () => {
    answer = refused(404, "not_found", "No map with id m.");
    await open();
    await wait(0);
    expect(alert()).toContain("Map not found");
  });
});
