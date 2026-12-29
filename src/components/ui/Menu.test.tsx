import { act, useState } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { HostElement, HostEvent, installDomHost } from "../testing/dom-host";
import { Button } from "./Button";
import { Menu, MenuItem, MenuLine, useAskAgain } from "./Menu";

/**
 * When an open menu lets go of its trigger. A scroll that moves the
 * trigger strands the menu, so it closes; a scroll that leaves the trigger
 * where it was (one delivered just after the press that opened it, or one
 * elsewhere on the page) does not, and neither does a scroll inside the
 * menu. A resize closes it whatever the trigger did: the menu's place and
 * its height were measured for the window as it was.
 *
 * The host computes no layout, so the trigger's box is the test's: it
 * stands where `trigger` says, and the menu has a fixed size.
 */

const trigger = { top: 200, left: 300 };
let host: ReturnType<typeof installDomHost>;
let root: ReturnType<typeof createRoot>;
const proto = HostElement.prototype as unknown as { getBoundingClientRect?: () => object };

beforeEach(() => {
  trigger.top = 200; trigger.left = 300;
  host = installDomHost();
  Object.assign(host.window, { innerWidth: 1440, innerHeight: 1000 });
  proto.getBoundingClientRect = function (this: HostElement) {
    if (this.getAttribute("aria-haspopup") === "menu") {
      return { top: trigger.top, left: trigger.left, bottom: trigger.top + 24, right: trigger.left + 24, width: 24, height: 24 };
    }
    return { top: 0, left: 0, bottom: 120, right: 160, width: 160, height: 120 };
  };
  const container = host.document.createElement("div");
  host.document.body.appendChild(container);
  root = createRoot(container as unknown as Element);
  act(() => root.render(
    <Menu label="Layer menu" trigger="⋯">
      <MenuItem onSelect={() => {}}>Delete layer</MenuItem>
    </Menu>,
  ));
});
afterEach(() => {
  act(() => root.unmount());
  delete proto.getBoundingClientRect;
  host.uninstall();
});

const button = () => host.document.querySelector('[aria-haspopup="menu"]')!;
const menu = () => host.document.querySelector('[role="menu"]');
const isOpen = () => button().getAttribute("aria-expanded") === "true" && menu() !== null;
function open() {
  act(() => button().click());
  expect(isOpen()).toBe(true);
}
/** A window event as the browser sends it: the window is its target. */
function onWindow(type: "scroll" | "resize") {
  act(() => { host.window.dispatchEvent({ type, target: host.window } as { type: string }); });
}

describe("an open menu", () => {
  it("closes on a resize, though its trigger has not moved", () => {
    open();
    onWindow("resize");
    expect(isOpen()).toBe(false);
  });

  it("stays open on a scroll that leaves its trigger where it was", () => {
    open();
    onWindow("scroll");
    expect(isOpen()).toBe(true);
  });

  it("closes on a scroll that moved its trigger", () => {
    open();
    trigger.top -= 120;
    onWindow("scroll");
    expect(isOpen()).toBe(false);
  });

  it("stays open on a scroll inside itself, its trigger moved or not", () => {
    open();
    trigger.top -= 120;
    act(() => { host.window.dispatchEvent({ type: "scroll", target: menu() } as { type: string }); });
    expect(isOpen()).toBe(true);
  });
});

/** A key on what has the focus, as a browser sends it: Enter presses a button or a link unless the page prevents it. */
function key(name: string, { held = false } = {}) {
  const on = host.document.activeElement!;
  const event = Object.assign(new HostEvent("keydown", { bubbles: true, cancelable: true }), { key: name, repeat: held });
  act(() => { if (on.dispatchEvent(event) && name === "Enter") on.click(); });
}

/** The menu drawn again with other props, opened by a press. */
function openWith(props: Partial<Parameters<typeof Menu>[0]>, items = <MenuItem onSelect={() => {}}>Delete layer</MenuItem>) {
  act(() => root.render(<Menu label="Layer menu" trigger="⋯" {...props}>{items}</Menu>));
  open();
  return menu()!;
}

describe("where a menu opens", () => {
  // The trigger is 24 high and the menu 120, with 6 between them.
  const top = (side: "below" | "above", at: number) => {
    trigger.top = at;
    const drawn = openWith({ side });
    const placed = drawn.style.top;
    act(() => button().click());
    return placed;
  };

  it("below its trigger, and above it where the window ends", () => {
    expect(top("below", 200)).toBe("230px");
    expect(top("below", 900)).toBe("774px");
  });

  it("above its trigger when asked to, and below it where the window begins", () => {
    expect(top("above", 200)).toBe("74px");
    expect(top("above", 900)).toBe("774px");
    expect(top("above", 40)).toBe("70px");
  });
});

describe("a menu under the application's button", () => {
  it("opens from it, named by its own words, and not while it is busy", () => {
    openWith({ triggerAs: Button, trigger: "Download" });
    expect(button().getAttribute("data-variant")).toBe("secondary");
    expect(button().getAttribute("aria-label")).toBeNull();
    act(() => button().click());
    act(() => root.render(<Menu label="Layer menu" triggerAs={Button} trigger="Preparing" busy><MenuLine /></Menu>));
    expect(button().getAttribute("aria-busy")).toBe("true");
    act(() => button().click());
    expect(menu()).toBeNull();
  });

  it("keeps the focus it was given back while what was chosen is on its way", () => {
    function Download() {
      const [busy, setBusy] = useState(false);
      return <Menu label="Format" triggerAs={Button} trigger={busy ? "Preparing" : "Download"} busy={busy}><MenuItem onSelect={() => setBusy(true)}>CSV</MenuItem></Menu>;
    }
    act(() => root.render(<Download />));
    act(() => button().click());
    act(() => menu()!.querySelector('[role="menuitem"]')!.click());
    expect(menu()).toBeNull();
    expect(button().textContent).toContain("Preparing");
    // A disabled button cannot hold the focus; this one says so and is none.
    expect(button().disabled).toBe(false);
    expect(button().getAttribute("aria-disabled")).toBe("true");
    expect(host.document.activeElement).toBe(button());
  });
});

describe("a menu that asks again", () => {
  function Rows() {
    const { asked, ask, cancel, body } = useAskAgain<"delete">();
    return asked ? (
      <span ref={body}><MenuItem danger>Confirm delete</MenuItem><MenuItem keepOpen onSelect={cancel}>Cancel</MenuItem></span>
    ) : (
      <span ref={body}><MenuItem>Rename</MenuItem><MenuItem danger keepOpen onSelect={(row) => ask("delete", row)}>Delete</MenuItem></span>
    );
  }
  const on = () => host.document.activeElement?.textContent;
  // A press does not move the focus to a button in every browser, so none is moved here.
  const press = (words: string) => act(() => menu()!.querySelectorAll('[role="menuitem"]').find((r) => r.textContent === words)!.click());

  it("carries the focus to the first of its new rows, and back to the row that asked", () => {
    openWith({}, <Rows />);
    press("Delete");
    expect(on()).toBe("Confirm delete");
    press("Cancel");
    expect(on()).toBe("Delete");
  });
});

describe("a key that is held down", () => {
  const on = () => host.document.activeElement?.textContent;

  it("asks, and does not go on to confirm", () => {
    let deleted = 0;
    function Rows() {
      const { asked, ask, cancel, body } = useAskAgain<"delete">();
      return asked ? (
        <span ref={body}><MenuItem danger onSelect={() => { deleted += 1; }}>Confirm delete</MenuItem><MenuItem keepOpen onSelect={cancel}>Cancel</MenuItem></span>
      ) : (
        <span ref={body}><MenuItem>Rename</MenuItem><MenuItem danger keepOpen onSelect={(row) => ask("delete", row)}>Delete</MenuItem></span>
      );
    }
    act(() => root.render(<Menu label="Layer menu" trigger="⋯"><Rows /></Menu>));
    act(() => button().focus());
    key("ArrowDown");
    // The arrows go on while they are held.
    key("ArrowDown", { held: true });
    expect(on()).toBe("Delete");
    key("Enter");
    expect(on()).toBe("Confirm delete");
    key("Enter", { held: true });
    key(" ", { held: true });
    expect([deleted, on()]).toEqual([0, "Confirm delete"]);
    key("Enter");
    expect(deleted).toBe(1);
  });

  it("does not open the menu again once a row is chosen", () => {
    let chosen = 0;
    act(() => root.render(<Menu label="Layer menu" trigger="⋯"><MenuItem onSelect={() => { chosen += 1; }}>Rename</MenuItem></Menu>));
    act(() => button().focus());
    key("Enter");
    expect(on()).toBe("Rename");
    key("Enter", { held: true });
    expect([chosen, isOpen()]).toEqual([0, true]);
    key("Enter");
    key("Enter", { held: true });
    expect([chosen, isOpen()]).toEqual([1, false]);
  });
});

describe("a menu over a page that listens", () => {
  it("keeps its presses to itself, on a row and beside one", () => {
    const heard: string[] = [];
    act(() => root.render(
      <div onKeyDown={(e) => heard.push(e.key)} onClick={() => heard.push("click")}>
        <Menu label="Export" trigger="⋯"><MenuItem href="/file.csv">CSV</MenuItem><MenuLine /></Menu>
      </div>,
    ));
    act(() => button().focus());
    key("ArrowDown");
    heard.length = 0;
    // The page's row under the menu opens on Enter and on a press.
    const row = host.document.activeElement!;
    act(() => { row.dispatchEvent(Object.assign(new HostEvent("keydown", { bubbles: true, cancelable: true }), { key: "Enter", repeat: false })); });
    act(() => { row.dispatchEvent(Object.assign(new HostEvent("keydown", { bubbles: true, cancelable: true }), { key: " ", repeat: false })); });
    act(() => menu()!.querySelector('[role="separator"]')!.click());
    expect(heard).toEqual([]);
  });
});

describe("where the focus may go while a menu is open", () => {
  const rows = <><MenuItem>Rename</MenuItem><MenuItem>Copy</MenuItem><MenuItem danger>Delete</MenuItem></>;
  const on = () => host.document.activeElement?.textContent;
  const focus = (el: HostElement) => act(() => { el.focus(); el.dispatchEvent(new HostEvent("focusin", { bubbles: true })); });

  it("closes when it goes to something else on the page, and leaves it there", () => {
    act(() => root.render(<><Menu label="Layer menu" trigger="⋯">{rows}</Menu><input /></>));
    open();
    focus(menu()!.querySelector('[role="menuitem"]')!);
    focus(button());
    expect(isOpen()).toBe(true);
    const field = host.document.querySelector("input")!;
    focus(field);
    expect(isOpen()).toBe(false);
    expect(host.document.activeElement).toBe(field);
  });

  it("goes on from the trigger to the rows by the arrows, Home and End, though a pointer opened it", () => {
    act(() => root.render(<Menu label="Layer menu" trigger="⋯">{rows}</Menu>));
    for (const [name, lands] of [["ArrowDown", "Rename"], ["ArrowUp", "Delete"], ["Home", "Rename"], ["End", "Delete"]]) {
      open();
      expect(host.document.activeElement).toBe(button());
      key(name);
      expect(on(), name).toBe(lands);
      act(() => button().click());
    }
  });
});

describe("a row", () => {
  const row = (item: React.ReactElement) => {
    const drawn = openWith({}, item).querySelector('[role="menuitem"]')!;
    act(() => button().click());
    return drawn;
  };
  /** The row's parts by the kit's names for them, in the order drawn. */
  const parts = (el: HostElement) => el.descendants().flatMap((e) => /_(icon|label|description)_/.exec(e.className)?.[1] ?? []);

  it("draws its icon, its words and the description under them", () => {
    const drawn = row(<MenuItem icon={<svg />} description="Every column">GeoParquet</MenuItem>);
    expect(parts(drawn)).toEqual(["icon", "label", "description"]);
    expect(drawn.textContent).toBe("GeoParquet Every column");
    expect(parts(row(<MenuItem>Rename</MenuItem>))).toEqual(["label"]);
  });

  it("stays a plain button of the adopter's own look when asked to, in the same walk", () => {
    const drawn = row(<MenuItem plain className="pill">CSV</MenuItem>);
    expect(drawn.className).toBe("pill");
    expect(parts(drawn)).toEqual([]);
  });

  it("refuses while it is held, and keeps its menu open so the reason can be read", () => {
    let chosen = 0;
    const drawn = openWith({}, <MenuItem disabled description="needs a geometry column" onSelect={() => { chosen += 1; }}>GeoJSON</MenuItem>);
    const held = drawn.querySelector('[role="menuitem"]')!;
    act(() => held.click());
    expect([chosen, held.getAttribute("aria-disabled"), isOpen()]).toEqual([0, "true", true]);
  });
});
