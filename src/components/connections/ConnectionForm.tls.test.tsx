import { afterEach, describe, expect, it, vi } from "vitest";
import { isValidElement, type ReactElement, type ReactNode } from "react";
import type { PgConnection } from "@/lib/metadata/connections";
import { HookHarness } from "../workflow-canvas/hook-harness";
vi.mock("react", async (original) => {
  const { useState, useRef, useEffect } = (await import("../workflow-canvas/hook-harness")).hookReact;
  return { ...await original<typeof import("react")>(), useState, useRef, useEffect };
});
import { FieldMessage, TextInput } from "@/components/ui/Field";
import { ConnectionForm } from "./ConnectionForm";

type Props = Record<string, unknown> & { children?: ReactNode };
function nodes(node: ReactNode): ReactElement<Props>[] {
  if (Array.isArray(node)) return node.flatMap(nodes);
  if (!isValidElement<Props>(node)) return [];
  return [node, ...nodes(node.props.children)];
}
function change(element: ReactElement<Props>, value: string) {
  (element.props.onChange as (event: { target: { value: string } }) => void)({ target: { value } });
}
afterEach(() => vi.unstubAllGlobals());
describe("invalid-paste parity in the production form callbacks", () => {
  it("fills nothing, shows the exact refusal and sends nothing after a refused paste", async () => {
    const send = vi.fn().mockResolvedValue(Response.json({ error: { message: "Source rejected" } }, { status: 502 }));
    vi.stubGlobal("fetch", send);
    const h = new HookHarness(() => ConnectionForm({ mode: "add", onSaved: vi.fn() }));
    const all = () => nodes(h.render());
    const url = () => all().find((n) => n.props.placeholder === "postgres://user:password@host:5432/database?sslmode=verify-full")!;
    const name = all().find((n) => n.props.placeholder === "City geodata")!;
    change(name, "Entered name");
    change(url(), "postgres://reader:prior-secret@prior.example.org/gis?sslmode=disable");
    const inputs = () => all().filter((n) => (n.type === "input" || n.type === TextInput) && n.props.placeholder !== "postgres://user:password@host:5432/database?sslmode=verify-full").map((n) => [n.props.value, n.props.checked]);
    const before = inputs();
    const submit = () => (all().find((n) => n.props.children === "Test & save connection")!.props.onClick as () => void)();
    submit();
    await vi.waitFor(() => expect(all().some((n) => n.props.role === "alert")).toBe(true));
    expect(JSON.parse(send.mock.calls[0][1].body)).toMatchObject({ host: "prior.example.org", password: "prior-secret", ssl: false });
    const alert = all().find((n) => n.props.role === "alert");
    send.mockClear();
    change(url(), "postgres://new:refused-secret@new.example.org/new?sslmode=unknown");
    expect(inputs()).toEqual(before);
    const notice = all().find((n) => n.type === FieldMessage && n.props.children)!;
    // Under its field, which says it is wrong and why; said politely, as it follows the typing.
    expect(url().props).toMatchObject({ "aria-invalid": true, "aria-describedby": notice.props.id });
    expect(notice.props.polite).toBe(true);
    expect(notice).toBeDefined();
    expect(nodes(notice).flatMap((n) => n.props.children)).toContain("This URL uses an unsupported or conflicting SSL mode; use verify-full for SSL with the server's certificate checked, require for SSL alone, or prefer, disable or allow for SSL not required.");
    expect(JSON.stringify(notice)).not.toContain("refused-secret");
    expect(all().find((n) => n.props.role === "alert")).toEqual(alert);
    submit();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(send, "the fields of the text before are not sent").not.toHaveBeenCalled();
    expect(url().props["aria-invalid"]).toBe(true);
    change(url(), "postgres://new:corrected-secret@new.example.org/new?sslmode=require");
    expect(all().some((n) => n.type === FieldMessage && n.props.children)).toBe(false);
    expect(url().props["aria-invalid"]).toBeUndefined();
    expect(all().some((n) => n.props.role === "alert")).toBe(false);
    h.unmount();
  });
});

describe("the certificate check in the form", () => {
  const PASTE = "postgres://user:password@host:5432/database?sslmode=verify-full";
  function form(connection?: PgConnection) {
    const h = new HookHarness(() => ConnectionForm({ mode: connection ? "edit" : "add", connection, onSaved: vi.fn() }));
    const all = () => nodes(h.render());
    const box = (label: string) => all().find((n) => n.type === "label" && [n.props.children].flat(3).some((part) => typeof part === "string" && part.includes(label)));
    const input = (label: string) => nodes(box(label)).find((n) => n.props.type === "checkbox");
    return {
      ssl: () => input("Require SSL for this connection")!.props.checked,
      check: () => input("Check the server's certificate")?.props.checked,
      set: (label: string, checked: boolean) => (input(label)!.props.onChange as (event: unknown) => void)({ target: { checked } }),
      paste: (value: string) => change(all().find((n) => n.props.placeholder === PASTE)!, value),
      said: () => all().flatMap((n) => n.props.children).filter((part) => typeof part === "string").join(" "),
      all, end: () => h.unmount(),
    };
  }
  const saved: PgConnection = {
    id: "c1", name: "City", host: "db.example.org", port: 5432, database: "gis", username: "reader", ssl: true, sslVerify: false,
    createdAt: "2026-08-31T00:00:00.000Z", status: "connected", lastCheckedAt: null, lastCheckError: null, serverVersion: null, postgisVersion: null,
  };

  it("starts a new connection with SSL and the check, and sends both", async () => {
    const send = vi.fn().mockResolvedValue(Response.json({ error: { message: "Source rejected" } }, { status: 502 }));
    vi.stubGlobal("fetch", send);
    const f = form();
    expect([f.ssl(), f.check()]).toEqual([true, true]);
    change(f.all().find((n) => n.props.placeholder === "City geodata")!, "City");
    f.paste("postgres://reader:secret@db.example.org/gis");
    expect([f.ssl(), f.check()]).toEqual([true, true]);
    (f.all().find((n) => n.props.children === "Test & save connection")!.props.onClick as () => void)();
    await vi.waitFor(() => expect(send).toHaveBeenCalledOnce());
    expect(JSON.parse(send.mock.calls[0][1].body)).toMatchObject({ host: "db.example.org", ssl: true, sslVerify: true });
    f.end();
  });

  it("offers the check only with SSL, and brings it back with SSL", () => {
    const f = form();
    f.set("Require SSL for this connection", false);
    expect([f.ssl(), f.check()]).toEqual([false, undefined]);
    f.set("Require SSL for this connection", true);
    expect([f.ssl(), f.check()]).toEqual([true, true]);
    f.set("Check the server's certificate", false);
    expect([f.ssl(), f.check()]).toEqual([true, false]);
    f.end();
  });

  it("takes both choices from a pasted string and says which", () => {
    const f = form();
    f.paste("postgres://reader:secret@db.example.org/gis?sslmode=require");
    expect([f.ssl(), f.check()]).toEqual([true, false]);
    expect(f.said()).toContain("SSL, certificate not checked");
    f.paste("postgres://reader:secret@db.example.org/gis?sslmode=verify-full");
    expect([f.ssl(), f.check()]).toEqual([true, true]);
    expect(f.said()).toContain("SSL, certificate checked");
    f.paste("postgres://reader:secret@db.example.org/gis?sslmode=prefer");
    expect([f.ssl(), f.check()]).toEqual([false, undefined]);
    f.end();
  });

  const SILENT = "postgres://reader:secret@db.example.org/gis";
  const openUrl = (f: ReturnType<typeof form>) => (f.all().find((n) => n.props.children === "Paste a new connection URL")!.props.onClick as () => void)();
  const SSL = "Require SSL for this connection", CHECK = "Check the server's certificate";

  it("takes back what an earlier string turned off when the next one says nothing of SSL, and says so", () => {
    for (const connection of [undefined, { ...saved, sslVerify: true }]) {
      const f = form(connection);
      if (connection) openUrl(f);
      f.paste(`${SILENT}?sslmode=disable`);
      f.paste(SILENT);
      expect([f.ssl(), f.check()]).toEqual([true, true]);
      expect(f.said()).toContain("from the URL; SSL, certificate checked. Check them, then test.");
      f.end();
    }
  });

  it.each<[string, PgConnection | undefined, [string, boolean][], [boolean, boolean | undefined]]>([
    ["a check turned on for a saved connection without one", saved, [[CHECK, true]], [true, true]],
    ["SSL and the check turned on for a saved connection without SSL", { ...saved, ssl: false }, [[SSL, true]], [true, true]],
    ["a check turned off for a saved connection with one", { ...saved, sslVerify: true }, [[CHECK, false]], [true, false]],
    ["a check turned off for a new connection", undefined, [[CHECK, false]], [true, false]],
    ["SSL turned off for a new connection", undefined, [[SSL, false]], [false, undefined]],
    ["nothing touched", saved, [], [true, false]],
  ])("leaves the switches as the person has them when a pasted string says nothing of SSL: %s", async (_what, connection, own, expected) => {
    const send = vi.fn().mockResolvedValue(Response.json({ error: { message: "Source rejected" } }, { status: 502 }));
    vi.stubGlobal("fetch", send);
    const f = form(connection);
    if (connection) openUrl(f);
    else change(f.all().find((n) => n.props.placeholder === "City geodata")!, "City");
    for (const [label, on] of own) f.set(label, on);
    f.paste(SILENT.replace("secret", "rotated"));
    expect([f.ssl(), f.check()]).toEqual(expected);
    // A string that asked for something in between changes nothing about that.
    f.paste(`${SILENT}?sslmode=disable`);
    f.paste(SILENT.replace("secret", "rotated"));
    expect([f.ssl(), f.check()]).toEqual(expected);
    (f.all().find((n) => ["Test & save connection", "Test & save changes"].includes(n.props.children as string))!.props.onClick as () => void)();
    await vi.waitFor(() => expect(send).toHaveBeenCalledOnce());
    expect(JSON.parse(send.mock.calls[0][1].body)).toMatchObject({ password: "rotated", ssl: expected[0], sslVerify: Boolean(expected[1]) });
    f.end();
  });

  it.each<[string, [string, boolean][], boolean]>([
    ["goes with that string where the person chose nothing", [], false],
    ["stays where the person had chosen it too", [[CHECK, true]], true],
  ])("a check an earlier string turned on, when the next one says nothing of SSL, %s", async (_what, own, checked) => {
    const send = vi.fn().mockResolvedValue(Response.json({ error: { message: "Source rejected" } }, { status: 502 }));
    vi.stubGlobal("fetch", send);
    const f = form(saved);
    openUrl(f);
    for (const [label, on] of own) f.set(label, on);
    f.paste(`${SILENT}?sslmode=verify-full`);
    expect([f.ssl(), f.check()]).toEqual([true, true]);
    f.paste(SILENT.replace("secret", "rotated"));
    expect([f.ssl(), f.check()]).toEqual([true, checked]);
    (f.all().find((n) => n.props.children === "Test & save changes")!.props.onClick as () => void)();
    await vi.waitFor(() => expect(send).toHaveBeenCalledOnce());
    expect(JSON.parse(send.mock.calls[0][1].body)).toMatchObject({ password: "rotated", ssl: true, sslVerify: checked });
    f.end();
  });

  it("explains the check beside it, on or off", () => {
    const f = form();
    const described = () => {
      const id = nodes(f.all()).find((n) => n.props["aria-describedby"])!.props["aria-describedby"];
      return f.all().filter((n) => n.props.id === id).flatMap((n) => n.props.children).join("");
    };
    for (const on of [true, false]) {
      f.set("Check the server's certificate", on);
      expect(described()).toContain("Makes sure this is your server before the password is sent.");
    }
    f.end();
  });

  it("shows a saved connection as it is, and does not turn its check on by itself", () => {
    const f = form(saved);
    expect([f.ssl(), f.check()]).toEqual([true, false]);
    f.set("Require SSL for this connection", false);
    f.set("Require SSL for this connection", true);
    expect([f.ssl(), f.check()]).toEqual([true, false]);
    f.end();
    const checked = form({ ...saved, sslVerify: true });
    expect([checked.ssl(), checked.check()]).toEqual([true, true]);
    checked.end();
  });

  it("keeps a saved check when a pasted string asks for less, and says so", () => {
    const f = form({ ...saved, sslVerify: true });
    (f.all().find((n) => n.props.children === "Paste a new connection URL")!.props.onClick as () => void)();
    for (const mode of ["require", "prefer"]) {
      f.paste(`postgres://reader:rotated@db.example.org/gis?sslmode=${mode}`);
      expect([f.ssl(), f.check()]).toEqual([true, true]);
      expect(f.said()).toContain("SSL and the certificate check stay on");
    }
    // Turned off by hand, it is the person's choice, and the string's mode counts.
    f.set("Check the server's certificate", false);
    f.paste("postgres://reader:rotated@db.example.org/gis?sslmode=require");
    expect([f.ssl(), f.check()]).toEqual([true, false]);
    expect(f.said()).toContain("SSL, certificate not checked");
    f.end();
  });
});
