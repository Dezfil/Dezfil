import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Account } from "@/lib/metadata/accounts";
import { installDomHost, type HostElement } from "../testing/dom-host";
import { formatExactTime } from "../when";
import { SignInHandOver, type HandOver } from "./SignInHandOver";

/** A new sign-in link is shown once: copying it is the main thing to do. */

const aylin: Account = { id: "aylin", name: "Aylin Demir", email: "aylin@example.test", sqlName: "aylin_demir", isAdmin: false, status: "invited",
  isOriginal: false, createdAt: "2026-12-28", updatedAt: "2026-12-28", lastSignInAt: null };
const expiresAt = "2027-01-04T21:47:00.000Z", signInUrl = "https://maps.example.test/accept#secret=once";

let host: ReturnType<typeof installDomHost>, root: ReturnType<typeof createRoot>, box: HostElement;
beforeEach(() => { host = installDomHost(); box = host.document.createElement("div"); host.document.body.appendChild(box); root = createRoot(box as unknown as Element); });
afterEach(() => { act(() => root.unmount()); host.uninstall(); vi.unstubAllGlobals(); });
const draw = (value: HandOver) => act(async () => root.render(<SignInHandOver value={value} onDone={() => {}} />));
const buttons = () => box.querySelectorAll("button").map(button => [button.textContent, button.getAttribute("data-variant")]);

it.each(["invited", "active"] as const)("says to copy the link now, for a person who is %s, with Copy link as the main button and the focus on it", async status => {
  await draw({ account: { ...aylin, status }, signInUrl, expiresAt });
  expect(box.querySelectorAll("p").map(line => line.textContent)).toEqual([
    "Copy this link now and give it to Aylin yourself. It will not be shown again.", `Expires ${formatExactTime(expiresAt)}.`]);
  expect(buttons()).toEqual([["Copy link", "primary"], ["Done", "secondary"]]);
  expect(host.document.activeElement?.textContent).toBe("Copy link");
});

it("keeps the words and the places once the link is copied", async () => {
  const written: string[] = [];
  vi.stubGlobal("navigator", { clipboard: { writeText: async (text: string) => { written.push(text); } } });
  await draw({ account: aylin, signInUrl, expiresAt });
  await act(async () => { box.querySelectorAll("button")[0].click(); });
  expect(written).toEqual([signInUrl]);
  expect(buttons()).toEqual([["Copied", "primary"], ["Done", "secondary"]]);
});

it("leaves Done as the main button where there is no link", async () => {
  await draw({ account: aylin });
  expect(buttons()).toEqual([["Done", "primary"]]);
});
