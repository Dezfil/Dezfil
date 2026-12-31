import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { newLinkLine } from "./entry-settings";
import { ASKING_MS, askWhetherItWorks, DEAD_LINK, deadLinkText, linkPage, NO_LINK_YET, secretIn, type LinkEvent, type LinkPage } from "./link-state";

/**
 * The page of a sign-in link without a browser: which of the three it shows
 * after what, the question with its end, and the words.
 */

const after = (...events: LinkEvent[]) => events.reduce(linkPage, NO_LINK_YET);
const opened = (round: number, secret = `link-${round}`): LinkEvent => ({ happened: "opened", round, secret });
const answered = (round: number, answer: "works" | "dead" | "unknown"): LinkEvent => ({ happened: "answered", round, answer });
const refused = (round: number): LinkEvent => ({ happened: "refused", round });

describe("what the page shows", () => {
  it.each<[string, LinkEvent[], LinkPage["shows"]]>([
    ["nothing is known yet", [], "asking"],
    ["a link was opened", [opened(1)], "asking"],
    ["the link works", [opened(1), answered(1, "works")], "form"],
    ["the link does not work", [opened(1), answered(1, "dead")], "dead"],
    ["the question failed", [opened(1), answered(1, "unknown")], "form"],
    ["the address holds no link", [opened(1, "")], "dead"],
    ["the form was sent and the link had died", [opened(1), answered(1, "works"), refused(1)], "dead"],
    ["the same after a question that failed", [opened(1), answered(1, "unknown"), refused(1)], "dead"],
    ["an answer comes after the form stands", [opened(1), answered(1, "unknown"), answered(1, "dead")], "form"],
    ["an answer comes after the link is known to be dead", [opened(1), answered(1, "dead"), answered(1, "works")], "dead"],
    ["another link is opened over a dead one", [opened(1), answered(1, "dead"), opened(2)], "asking"],
    ["another link is opened over a form", [opened(1), answered(1, "works"), opened(2)], "asking"],
    ["the address loses its link", [opened(1), answered(1, "works"), opened(2, "")], "dead"],
    ["the first answer comes while the second is asked about", [opened(1), opened(2), answered(1, "dead")], "asking"],
    ["the first answer comes last, a no", [opened(1), opened(2), answered(2, "works"), answered(1, "dead")], "form"],
    ["the first answer comes last, a yes", [opened(1), opened(2), answered(2, "dead"), answered(1, "works")], "dead"],
    ["the first link's form is refused under the second's", [opened(1), answered(1, "works"), opened(2), answered(2, "works"), refused(1)], "form"],
    ["the first link's form is refused while the second is asked about", [opened(1), answered(1, "works"), opened(2), refused(1)], "asking"],
  ])("when %s", (_when, events, shows) => {
    expect(after(...events).shows).toBe(shows);
  });

  it("holds the secret of the link opened last, and knows a dead link that took a form's place", () => {
    expect(after(opened(1), answered(1, "works"), opened(2), answered(2, "works"))).toEqual({ round: 2, secret: "link-2", shows: "form" });
    expect(after(opened(1), answered(1, "works"), refused(1)).afterForm).toBe(true);
    expect(after(opened(1), answered(1, "dead")).afterForm).toBeUndefined();
    expect(after(opened(1), answered(1, "works"), refused(1), opened(2), answered(2, "dead")).afterForm).toBeUndefined();
  });

  it.each([["#secret=dz_link_abc-_9", "dz_link_abc-_9"], ["#secret=dz%5Flink", "dz_link"], ["#other=1&secret=half", "half"], ["#secret=", ""], ["#ticket=head.body", ""], ["#", ""], ["", ""]])("reads the secret in %j", (hash, secret) => {
    expect(secretIn(hash)).toBe(secret);
  });
});

describe("the question", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it("sends the secret in the body, once, and never in the address", async () => {
    const fetcher = vi.fn<typeof fetch>(async () => Response.json({ usable: true }));
    expect(await askWhetherItWorks("dz_link_once", new AbortController(), fetcher)).toEqual({ answer: "works" });
    expect(fetcher.mock.calls.map(([url, init]) => [url, init?.method, init?.body, init?.cache])).toEqual([["/api/auth/link", "POST", '{"secret":"dz_link_once"}', "no-store"]]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("knows whose account a working link opens, and nothing of whose a dead one was", async () => {
    const found = (body: object) => askWhetherItWorks("once", new AbortController(), async () => Response.json(body));
    expect(await found({ usable: true, email: "ada@example.test" })).toEqual({ answer: "works", email: "ada@example.test" });
    expect(await found({ usable: true, email: null })).toEqual({ answer: "works" });
    expect(await found({ usable: false, email: "ada@example.test" })).toEqual({ answer: "dead" });
  });

  it.each<[string, () => Promise<Response>, string]>([
    ["a yes", async () => Response.json({ usable: true }), "works"],
    ["a no", async () => Response.json({ usable: false }), "dead"],
    ["no network", async () => { throw new TypeError("Failed to fetch"); }, "unknown"],
    ["a busy server", async () => new Response("<html></html>", { status: 503 }), "unknown"],
    ["a refusal", async () => Response.json({ error: { code: "forbidden", message: "" } }, { status: 403 }), "unknown"],
    ["an error that says no", async () => Response.json({ usable: false }, { status: 500 }), "unknown"],
    ["a page of somebody else's", async () => new Response("<html>Sign in to this network</html>"), "unknown"],
    ["an answer that says nothing", async () => Response.json({}), "unknown"],
    ["an answer that is nothing", async () => Response.json(null), "unknown"],
    ["a no that is no truth value", async () => Response.json({ usable: 0 }), "unknown"],
  ])("takes %s for what it is", async (_what, answer, says) => {
    expect(await askWhetherItWorks("once", new AbortController(), answer)).toEqual({ answer: says });
  });

  it.each<[string, () => Promise<Response>]>([
    ["the answer", () => new Promise(() => {})],
    ["the rest of an answer that began", async () => new Response(new ReadableStream({ start(stream) { stream.enqueue(new TextEncoder().encode('{"usable":')); } }))],
  ])("ends by itself when %s never comes, and lets the request go", async (_what, answer) => {
    const asking = new AbortController(), ended = vi.fn();
    void askWhetherItWorks("once", asking, answer).then(ended);
    await vi.advanceTimersByTimeAsync(ASKING_MS - 1);
    expect(ended).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(ended).toHaveBeenCalledExactlyOnceWith({ answer: "unknown" });
    expect(asking.signal.aborted).toBe(true);
  });

  it("waits a few seconds at most", () => { expect(ASKING_MS).toBeLessThanOrEqual(10_000); });
});

describe("the words of a dead link", () => {
  it("name the usual reasons as what may be, and whom to ask once that is known", () => {
    expect(DEAD_LINK).toBe("This sign-in link doesn’t work");
    expect(deadLinkText("")).toBe("It may have been used already, have expired, or been replaced by a newer one. Ask an admin for a new one.");
    expect(deadLinkText(null)).toBe(deadLinkText(""));
    expect(deadLinkText("the GIS team at gis@example.org.")).toBe("It may have been used already, have expired, or been replaced by a newer one. Ask the GIS team at gis@example.org for a new one.");
    expect(deadLinkText(undefined)).toBe("It may have been used already, have expired, or been replaced by a newer one.");
    expect(newLinkLine("  the helpdesk ")).toBe("Ask the helpdesk for a new one.");
  });
});
