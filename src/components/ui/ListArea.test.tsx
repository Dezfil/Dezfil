import { act, StrictMode, useEffect, useRef, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HostElement, type HostNode } from "../testing/dom-host";
import { mountForm } from "../testing/field-host";
import { ListArea, type ListShown } from "./ListArea";

/**
 * The block in a list's place, over a clock the test holds: when it stands,
 * what a screen reader is told of it, and where the focus goes with it.
 */

const LOADING: ListShown = { is: "loading", sentence: "Reading your maps…" };
const EMPTY: ListShown = { is: "empty", heading: "No maps yet", sentence: "A map shows your data.", button: { does: "add", says: "New map" } };
const GONE: ListShown = { is: "empty", heading: "This project can't be opened", sentence: "It was deleted.", button: { does: "all", says: "Show all maps" } };
const FAILED: ListShown = { is: "failed", heading: "Your maps didn't load", sentence: "The server is busy.", button: { does: "again", says: "Try again" }, detail: "Not yet." };
const none = (typed: string): ListShown => ({ is: "none", heading: "No maps match", typed, sentence: "Check the spelling.", button: { does: "clear", says: "Clear search" } });
const LIST: ListShown = { is: "list" };

const pressed = vi.fn();
function Page({ shown, of, keep, busy, again = () => pressed("again") }: { shown: ListShown; of?: string; keep?: boolean; busy?: boolean; again?: () => void }) {
  const title = useRef<HTMLHeadingElement>(null);
  const search = useRef<HTMLInputElement>(null);
  return (
    <div>
      <h1 ref={title} tabIndex={-1}>Maps</h1>
      <input ref={search} aria-label="Search maps" />
      <button>Elsewhere</button>
      <button data-away={shown.is === "empty" || undefined}>In the heading</button>
      <ListArea shown={shown} of={of} keep={keep} busy={busy} icon={<i data-page-icon />} title={title} search={search}
        onAdd={() => pressed("add")} onAll={() => pressed("all")} onAgain={again} onClear={() => pressed("clear")}>
        <ul data-list><li><button>A map</button></li></ul>
      </ListArea>
    </div>
  );
}

/** A page whose Try again loads, as the lists' does. */
let live: (shown: ListShown) => void;
function Live({ of }: { of?: string }) {
  const [shown, setShown] = useState(FAILED);
  useEffect(() => { live = setShown; }, []);
  return <Page shown={shown} of={of} again={() => setShown(LOADING)} />;
}

let form: ReturnType<typeof mountForm>;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  pressed.mockClear();
  form = mountForm();
});
afterEach(() => {
  form.unmount();
  vi.useRealTimers();
});
const show = (shown: ListShown, over: { of?: string; keep?: boolean; busy?: boolean } = {}) => form.render(<Page shown={shown} {...over} />);
const wait = (ms: number) => act(async () => { vi.advanceTimersByTime(ms); });
const sign = () => form.all("[data-sign]").map((s) => s.getAttribute("data-sign"));
const list = () => form.all("[data-list]").length;
/** The pieces of text a screen reader has of a place: none that is hidden from it. */
const pieces = (node: HostNode): HostNode[] =>
  node instanceof HostElement && node.hasAttribute("aria-hidden") ? [] : node.childNodes.length === 0 ? [node] : node.childNodes.flatMap(pieces);
const heard = (node: HostNode): string => pieces(node).map((piece) => piece.textContent).join("");
const polite = () => heard(form.one('[aria-live="polite"]'));
const urgent = () => form.all('[role="alert"]').map(heard);
/** Where the focus is, by the text or the name of what has it. */
const focus = () => {
  const el = form.document.activeElement;
  return !el?.isConnected ? "nowhere" : el.getAttribute("aria-label") ?? el.textContent;
};
const press = (text: string) => act(async () => { const b = form.button(text); b.focus(); b.click(); });

describe("while the list loads", () => {
  it("leaves the place empty for 300 ms, then says so", async () => {
    await show(LOADING);
    await wait(299);
    expect([sign(), polite(), list()]).toEqual([[], "", 0]);
    await wait(1);
    expect([sign(), polite(), list()]).toEqual([["loading"], "Reading your maps…", 0]);
    expect(form.all("svg")).toHaveLength(1);
  });

  it("never draws a sign for an answer within that time", async () => {
    await show(LOADING);
    await wait(250);
    await show(LIST);
    await wait(1000);
    expect([sign(), polite(), list()]).toEqual([[], "", 1]);
  });

  it("waits its whole time again for another project, picked while the first one still loads", async () => {
    await show(LOADING, { of: "berlin" });
    await wait(250);
    await show(LOADING, { of: "port" });
    await wait(299);
    expect(sign()).toEqual([]);
    await wait(1);
    expect(sign()).toEqual(["loading"]);
    // It stood for one, and the next begins anew.
    await show(LOADING, { of: "quay" });
    expect(sign()).toEqual([]);
  });

  it("does not take one project's Try again for the next one's", async () => {
    await form.render(<Live of="berlin" />);
    await press("Try again");
    expect(sign()).toEqual(["loading"]);
    await form.render(<Live of="port" />);
    expect(sign()).toEqual([]);
    await wait(300);
    expect(sign()).toEqual(["loading"]);
  });

  it("says so at once after Try again, and waits again when another project is picked", async () => {
    await form.render(<Live />);
    await press("Try again");
    expect([sign(), polite()]).toEqual([["loading"], "Reading your maps…"]);
    await act(async () => live(FAILED));
    await act(async () => live(LOADING));
    expect(sign()).toEqual([]);
    await wait(300);
    expect(sign()).toEqual(["loading"]);
  });
});

describe("the block", () => {
  it("draws one state at a time, with its sign, and the list alone when there is one", async () => {
    for (const [shown, is] of [[EMPTY, "empty"], [FAILED, "failed"], [none("hexbin"), "none"]] as const) {
      await show(shown);
      expect([sign(), list()]).toEqual([[is], 0]);
    }
    await show(LIST);
    expect([sign(), list(), polite(), urgent()]).toEqual([[], 1, "", []]);
    await show(EMPTY);
    expect(form.all("[data-page-icon]")).toHaveLength(1);
  });

  it("quotes what was typed in its heading", async () => {
    await show(none("hexbin"));
    expect(form.one("h2").textContent).toBe("No maps match “hexbin”");
  });

  it("keeps the server's own words closed, and offers none where there are none", async () => {
    await show(FAILED);
    const detail = form.one("details");
    expect([detail.hasAttribute("open"), detail.textContent]).toEqual([false, "Technical detailNot yet."]);
    await show({ ...FAILED, detail: null });
    expect(form.all("details")).toHaveLength(0);
  });

  it("hangs below a list that stays, which is not drawn anew", async () => {
    await show(LIST, { keep: true });
    const row = form.one("[data-list]");
    await show(none("hexbin"), { keep: true });
    expect(form.one("[data-list]") === row).toBe(true);
    expect(sign()).toEqual(["none"]);
  });

  it("holds its button while the new one is made", async () => {
    await show(EMPTY, { busy: true });
    expect(form.button("New map").disabled).toBe(true);
  });
});

describe("what is told", () => {
  it("says loading, empty and no match in the one polite place, and a failure at once", async () => {
    await show(LOADING);
    const place = form.one('[aria-live="polite"]');
    await wait(300);
    expect([polite(), urgent()]).toEqual(["Reading your maps…", []]);
    await show(EMPTY);
    expect([polite(), urgent()]).toEqual(["No maps yetA map shows your data.", []]);
    await show(none("hexbin"));
    expect([polite(), urgent()]).toEqual(["No maps match Check the spelling.", []]);
    await show(FAILED);
    expect([polite(), urgent()]).toEqual(["", ["Your maps didn't loadThe server is busy."]]);
    // A place that comes with its words is not listened to yet: it is the same one throughout.
    expect(form.one('[aria-live="polite"]') === place).toBe(true);
    expect(place.hasAttribute("role")).toBe(false);
  });

  it("says no match once while ten letters are typed", async () => {
    await show(LIST);
    expect(polite()).toBe("");
    await show(none("h"));
    expect(polite()).toBe("No maps match Check the spelling.");
    // Told once: the same pieces of text stand, untouched, whatever is typed.
    // New ones with the same words would be read out again.
    const place = form.one('[aria-live="polite"]');
    const told = pieces(place).map((piece) => [piece, piece.textContent]);
    for (let n = 2; n <= 10; n += 1) {
      await show(none("hexbinhexb".slice(0, n)));
      const now = pieces(form.one('[aria-live="polite"]'));
      expect(now.length === told.length && now.every((piece, i) => piece === told[i][0] && piece.textContent === told[i][1]), `letter ${n}`).toBe(true);
    }
    expect(form.one('[aria-live="polite"]') === place).toBe(true);
  });
});

describe("the focus", () => {
  it("goes to the title with Try again and Show all, and to the search with a Clear", async () => {
    await show(FAILED);
    await press("Try again");
    expect(focus()).toBe("Maps");
    await show(GONE);
    await press("Show all maps");
    expect(focus()).toBe("Maps");
    await show(none("hexbin"));
    await press("Clear search");
    expect(focus()).toBe("Search maps");
    expect(pressed.mock.calls).toEqual([["again"], ["all"], ["clear"]]);
  });

  it("goes to the title when the first item lands and the block goes with it", async () => {
    await show(EMPTY);
    await press("New map");
    expect(focus()).toBe("New map");
    await show(LIST);
    expect(focus()).toBe("Maps");
  });

  it("goes on from the heading's button when that hides: to the block's own, else to the title", async () => {
    const held = async (next: ListShown) => {
      await show(LIST);
      await act(async () => form.button("In the heading").focus());
      await show(next);
      return focus();
    };
    expect(await held(EMPTY)).toBe("New map");
    expect(await held(GONE)).toBe("Show all maps");
    expect(await held({ ...EMPTY, button: undefined })).toBe("Maps");
    // It hides for an empty list only.
    expect(await held(none("hexbin"))).toBe("In the heading");
  });

  it("stays on the block's button, given a moment before, when the block's parts are set up twice", async () => {
    // A development build runs every new effect twice, and its cleaning up in between.
    const strictly = (shown: ListShown) => form.render(<StrictMode><Page shown={shown} /></StrictMode>);
    await strictly(LIST);
    await act(async () => form.button("In the heading").focus());
    await strictly(EMPTY);
    await strictly({ ...EMPTY });
    expect(focus()).toBe("New map");
  });

  it("stays where it is when it was not in the block", async () => {
    await show(EMPTY);
    await act(async () => form.button("Elsewhere").focus());
    await show(LIST);
    expect(focus()).toBe("Elsewhere");
  });
});
