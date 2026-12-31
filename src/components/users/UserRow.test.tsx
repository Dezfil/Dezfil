import { act } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Account } from "@/lib/metadata/accounts";
import { cssRules } from "../testing/css-rules";
import { HostEvent, installDomHost, type HostElement } from "../testing/dom-host";
import { UserRow } from "./UserRow";
import { formatDay } from "../when";

/**
 * A person's row on the Users page. The person cell holds the name alone;
 * opened, the row states its facts first (when the account was added, its
 * SQL name), then the actions, and only the two that end or remove an
 * account stand apart on the right in the danger look.
 */

const person: Account = {
  id: "p", name: "Ada Quill", email: "ada@example.test", sqlName: "ada_quill", isAdmin: false, status: "invited",
  isOriginal: false, createdAt: "2026-10-20T09:00:00Z", updatedAt: "2026-10-20T09:00:00Z", lastSignInAt: null,
};

let host: ReturnType<typeof installDomHost>;
let container: HostElement;
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  host = installDomHost();
  container = host.document.createElement("div");
  host.document.body.appendChild(container);
  root = createRoot(container as unknown as Element);
});
afterEach(() => {
  act(() => root.unmount());
  host.uninstall();
});

let removals = 0;
function draw(account: Account, { own = false, open = true } = {}) {
  act(() => root.render(<UserRow account={account} own={own} open={open} busy={false} handOver={null}
    onToggle={() => {}} onAccess={async () => true} onReset={async () => true} onRemovePicture={() => { removals += 1; }} onDone={() => {}} onDelete={() => {}} />));
  const line = container.querySelector("button[aria-expanded]")!;
  const actions = container.querySelectorAll("button").filter(b => b !== line);
  const named = (text: string) => actions.find(b => b.textContent === text);
  const apart = (button: HostElement | undefined) => /dangerZone/.test(button?.parentElement?.className ?? "");
  return { line, named, apart, facts: container.querySelectorAll("p").find(p => /facts/.test(p.className)) };
}

it("keeps the SQL name out of the person cell and states it with the added date in the opened row", () => {
  const closed = draw(person, { open: false });
  expect(closed.line.textContent).toContain("Ada Quill");
  expect(container.textContent).not.toContain("ada_quill");

  const { facts } = draw(person);
  expect(facts?.textContent).toContain("SQL name ada_quill");
  expect(facts?.textContent).toContain(`Added ${formatDay(person.createdAt)}`);
});

it("asks before a new link with what it ends for this person", () => {
  const asked = (account: Account, press: string) => {
    const { named } = draw(account);
    act(() => { named(press)!.click(); });
    const words = container.querySelectorAll("p").find(p => /note/.test(p.className))?.textContent;
    act(() => { draw(account).named("Cancel")!.click(); });
    return words;
  };
  expect(asked(person, "New sign-in link")).toBe("The link you gave them before stops working.");
  expect(asked({ ...person, status: "active", lastSignInAt: "2026-10-21T09:00:00Z" }, "Reset password")).toContain("any AI key of theirs is removed");
});

it("sets Deactivate and Delete apart in the danger look, and only those", () => {
  const invited = draw(person);
  for (const name of ["Deactivate", "Delete invitation"]) {
    expect(invited.named(name)?.getAttribute("data-variant"), name).toBe("danger");
    expect(invited.apart(invited.named(name)), name).toBe(true);
  }
  for (const name of ["New sign-in link", "Make admin"]) {
    expect(invited.named(name)?.getAttribute("data-variant"), name).not.toBe("danger");
    expect(invited.apart(invited.named(name)), name).toBe(false);
  }

  const off = draw({ ...person, status: "deactivated", lastSignInAt: "2026-10-21T09:00:00Z" });
  expect(off.named("Delete account")?.getAttribute("data-variant")).toBe("danger");
  expect(off.apart(off.named("Delete account"))).toBe(true);
  expect(off.apart(off.named("Reactivate"))).toBe(false);
});

it.each([
  ["invited", null, "Delete invitation"],
  ["deactivated", null, "Delete invitation"],
  ["deactivated", "2026-10-21T09:00:00Z", "Delete account"],
  ["active", "2026-10-21T09:00:00Z", undefined],
] as const)("offers an %s person who last signed in at %s: %s", (status, lastSignInAt, label) => {
  for (const isAdmin of [false, true]) {
    draw({ ...person, status, lastSignInAt, isAdmin });
    expect(container.querySelectorAll("button").map(b => b.textContent).filter(text => text?.startsWith("Delete"))).toEqual(label ? [label] : []);
  }
});

it("dresses Change password like the row's other buttons, on both grounds", () => {
  const css = (file: string, selector: string) => cssRules(file).filter(rule => rule.selector === selector).map(rule => rule.body).join();
  const link = css("src/components/users/UsersScreen.module.css", ".passwordLink"), button = css("src/components/ui/Button.module.css", '.btn[data-variant="secondary"]');
  for (const property of ["color", "background", "border"]) {
    const value = (body: string) => new RegExp(`(?<![-\\w])${property}:\\s*([^;]+);`).exec(body)?.[1];
    expect(value(button), property).toBeTruthy(); expect(value(link), property).toBe(value(button));
  }
});

it("states the facts on the person's own row, which offers no Deactivate", () => {
  // Static: the own row's password link prefetches, which the test host cannot run.
  const html = renderToStaticMarkup(<UserRow account={{ ...person, status: "active" }} own open busy={false} handOver={null}
    onToggle={() => {}} onAccess={async () => true} onReset={async () => true} onRemovePicture={() => {}} onDone={() => {}} onDelete={() => {}} />);
  expect(html).toContain("ada_quill");
  expect(html).toContain("Change password");
  expect(html).not.toContain(">Deactivate<");
});

it("keeps the danger pair 24px from the everyday actions", () => {
  const zone = cssRules("src/components/users/UsersScreen.module.css").filter(rule => rule.selector === ".dangerZone");
  expect(zone.map(rule => /margin-left:\s*([^;]+);/.exec(rule.body)?.[1])).toEqual(["24px"]);
});

it("draws the person's picture in the row's circle by its version, over their first two initials until it loads", async () => {
  draw({ ...person, name: "Ada Byron Quill", pictureVersion: "p1" }, { open: false });
  const face = container.querySelector("[data-face]")!;
  expect(face.className).toMatch(/avatar/);
  expect(face.querySelector("img")?.getAttribute("src")).toBe("/api/accounts/ada_quill/picture?v=p1");
  expect(face.textContent).toBe("AB");
  await act(async () => { face.querySelector("img")!.dispatchEvent(new HostEvent("load")); });
  expect(face.getAttribute("data-face")).toBe("picture");
  expect(face.textContent).toBe("");
});

it("draws the initials alone, asking for no picture, for a person who has none", () => {
  draw({ ...person, name: "Ada Byron Quill" }, { open: false });
  expect(container.querySelector("[data-face]")?.textContent).toBe("AB");
  expect(container.querySelector("img")).toBeNull();
});

it("draws a deactivated person's initials in the muted ink, never faded, and fades their picture alone", () => {
  draw({ ...person, status: "deactivated", pictureVersion: "p1" }, { open: false });
  const face = container.querySelector("[data-off]")!.querySelector("[data-face]");
  expect(face?.className).toMatch(/avatar/);
  expect(face?.querySelector("img")).toBeTruthy();
  const rules = cssRules("src/components/users/UsersScreen.module.css");
  const ink = rules.filter(rule => rule.selector === ".row[data-off] .avatar");
  expect(ink.map(rule => /(?<![-\w])color:\s*([^;]+);/.exec(rule.body)?.[1])).toEqual(["var(--fg-muted)"]);
  const faded = rules.filter(rule => rule.selector.startsWith(".row[data-off]") && /opacity:/.test(rule.body));
  expect(faded.map(rule => [rule.selector, /opacity:\s*([^;]+);/.exec(rule.body)?.[1]])).toEqual([['.row[data-off] .avatar[data-face="picture"] img', "0.5"]]);
});

describe("Remove picture", () => {
  const pictured = { ...person, status: "active" as const, pictureVersion: "p1" };
  it("stands among an active person's everyday actions while they have a picture, and asks for its removal at once", () => {
    removals = 0;
    const row = draw(pictured);
    const button = row.named("Remove picture");
    expect(button?.getAttribute("data-variant")).not.toBe("danger");
    expect(row.apart(button)).toBe(false);
    act(() => { button!.click(); });
    expect(removals).toBe(1);
  });

  it("stands beside Reactivate on a deactivated person's row, apart from Delete account", () => {
    const row = draw({ ...pictured, status: "deactivated", lastSignInAt: "2026-10-21T09:00:00Z" });
    expect(row.named("Reactivate")).toBeTruthy();
    expect(row.named("Remove picture")?.getAttribute("data-variant")).toBe("secondary");
    expect(row.apart(row.named("Remove picture"))).toBe(false);
    expect(row.apart(row.named("Delete account"))).toBe(true);
  });

  it("is not offered for a person without a picture", () => {
    for (const status of ["active", "deactivated"] as const) {
      expect(draw({ ...person, status }).named("Remove picture"), status).toBeUndefined();
    }
  });

  it("is never offered on one's own row", () => {
    // Static: the own row's password link prefetches, which the test host cannot run.
    const html = renderToStaticMarkup(<UserRow account={pictured} own open busy={false} handOver={null}
      onToggle={() => {}} onAccess={async () => true} onReset={async () => true} onRemovePicture={() => {}} onDone={() => {}} onDelete={() => {}} />);
    expect(html).toContain("Change password");
    expect(html).not.toContain("Remove picture");
  });
});

it("tags your own row, and nobody else's", () => {
  const tags = () => container.querySelectorAll("span").filter(e => e.textContent === "You");
  draw(person, { open: false });
  expect(tags()).toHaveLength(0);
  // Closed: the open own row's password link prefetches, which the test host cannot run.
  draw(person, { own: true, open: false });
  expect(tags()).toHaveLength(1);
  expect(container.querySelector("b")?.textContent).toBe("Ada Quill");
});
