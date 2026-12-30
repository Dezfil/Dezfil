import { readFileSync } from "node:fs";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it } from "vitest";
import { cssRules } from "../testing/css-rules";
import { installDomHost, type HostElement } from "../testing/dom-host";
import { InviteUserRow } from "./InviteUserRow";

/**
 * The invitation row's notes sit under the form, inside the invitation, and
 * start where the table's rows and cells start rather than flush against the
 * table's edge. The row itself is as wide as the card shows.
 */

const SHEET = "src/components/users/UsersScreen.module.css";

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

/** The left side of a padding shorthand. */
function leftOf(padding: string): string {
  const parts = padding.trim().split(/\s+/);
  return parts[parts.length === 4 ? 3 : parts.length === 1 ? 0 : 1];
}
/** The left padding the selector's last padding declaration sets. */
function paddingLeft(selector: string): string | null {
  const paddings = cssRules(SHEET)
    .filter((r) => r.selector === selector)
    .map((r) => /(?:^|;)\s*padding:\s*([^;]+);/.exec(r.body)?.[1])
    .filter((p): p is string => p !== undefined);
  return paddings.length ? leftOf(paddings[paddings.length - 1]) : null;
}

const NO_EMAIL = "Dezfil sends no email. Next you get a sign-in link to pass on yourself.";
const SERVICE = "Dezfil sends no email. They sign in at the sign-in service with this email address.";
const ADMINS = "Admins manage people and this instance’s settings. Like everyone, they see only their own work and what is shared with them.";

it.each([[false, NO_EMAIL], [true, SERVICE]])("says from the start that no email is sent, and what an admin can do while Admin is ticked (a sign-in service: %s)", async (external, says) => {
  await act(async () => root.render(<InviteUserRow external={external} onCreated={() => {}} onCancel={() => {}} onReactivate={async () => {}} />));
  const notes = () => container.querySelectorAll("p").map(p => p.textContent);
  expect(notes()).toEqual([says]);
  const admin = container.querySelectorAll("label").find((l) => l.textContent === "Admin")!.querySelector("input")!;
  expect(admin.getAttribute("aria-describedby")).toBeNull();
  const tick = (checked: boolean) => act(async () => { admin.checked = checked; admin.click(); });
  await tick(true);
  expect(notes()).toEqual([says, ADMINS]);
  expect(container.querySelector(`[id="${admin.getAttribute("aria-describedby")}"]`)?.textContent).toBe(ADMINS);
  await tick(false);
  expect(notes()).toEqual([says]);
});

it("insets the notes like the table's rows and cells", async () => {
  await act(async () => root.render(<InviteUserRow onCreated={() => {}} onCancel={() => {}} onReactivate={async () => {}} />));
  const note = container.querySelector("p")!;
  expect(note.parentElement!.className).toMatch(/notes/);
  expect(note.parentElement!.parentElement!.className).toMatch(/invitation/);

  const rows = paddingLeft(".rowLine");
  expect(rows).toBe("12px");
  expect(paddingLeft(".newRow")).toBe(rows);
  expect(paddingLeft(".ledger .columns")).toBe(rows);
  expect(paddingLeft(".notes")).toBe(rows);
});

it("fits what the card shows at every width: the fields leave the columns before those need more room than there is", () => {
  const css = readFileSync(SHEET, "utf8"), rules = cssRules(SHEET);
  const value = (selector: string, property: string) => rules.filter((r) => r.selector === selector).map((r) => new RegExp(`(?<![-\\w])${property}:\\s*([^;]+);`).exec(r.body)?.[1]).find(Boolean);
  // As wide as the card shows, where the rows are as wide as their columns.
  expect(value(".invitation", "min-width")).toBeUndefined();
  expect([value(".invitation", "position"), value(".invitation", "left"), value(".invitation", "container")]).toEqual(["sticky", "0", "invitation / inline-size"]);
  // What the columns, their gaps and the padding need at the least.
  const columns = value(".ledger .columns, .rowLine, .newRow", "grid-template-columns") ?? value(".newRow", "grid-template-columns")!;
  const least = [...columns.matchAll(/minmax\((\d+)px|(?<![\d.])(\d+)px(?=\s|$)/g)].reduce((sum, match) => sum + Number(match[1] ?? match[2]), 0) + 5 * 16 + 16 + 12;
  const steps = [...css.matchAll(/@container invitation \(max-width: (\d+)px\) \{\s*\.newRow \{([^}]+)\}/g)].map((m) => [Number(m[1]), m[2]] as const);
  expect(steps[0][0]).toBe(least - 1);
  expect(steps[0][1]).toContain("min-width: 0");
  for (const [, body] of steps) expect(body).toMatch(/grid-template-columns: (minmax\(0, 1fr\) ?)+;/);
});
