import { randomUUID } from "node:crypto";
import { test, expect, type Locator, type Page } from "@playwright/test";

// Run on a new isolated instance, bypassing shared global account provisioning.
const firstRun = process.env.DEZFIL_E2E_FIRST_RUN === "1";
const email = "entry-browser@example.test";
const password = "field notebooks at dawn";

async function storedSession(page: Page) {
  const response = await page.request.get("/api/auth/session");
  expect(response.status()).toBe(200);
  const name = response.headers()["set-cookie"].split("=")[0];
  return (await page.context().cookies()).find(cookie => cookie.name === name)!;
}

test.use({ storageState: { cookies: [], origins: [] } });

test.describe("account entry", () => {
  test.describe.configure({ mode: "serial" });
  test.skip(!firstRun, "Requires an isolated instance with no accounts and DEZFIL_E2E_FIRST_RUN=1.");

  test("first account, password refusal, the entry photograph and session reload", async ({ page, baseURL }) => {
    expect((await (await page.request.get("/api/auth/entry")).json()).setupRequired).toBe(true);
    await page.goto("/setup");
    await expect(page.getByRole("heading", { name: "Create the first account" })).toBeVisible();
    await expect(page.getByText("It becomes this instance's admin.")).toBeVisible();
    await expect(page.getByText("At least 8 characters.")).toBeVisible();
    const pane = page.locator('aside[aria-label="Dezfil"]');
    await expect(pane).not.toContainText("°");
    expect(await pane.evaluate(element => getComputedStyle(element).backgroundImage)).toContain("/entry/river-delta.webp");
    const photo = await page.request.get("/entry/river-delta.webp");
    expect(photo.status()).toBe(200);
    expect(photo.headers()["content-type"]).toBe("image/webp");
    await page.getByLabel("Name", { exact: true }).fill("Browser fixture");
    await page.getByLabel("Email", { exact: true }).fill(email);
    await page.getByLabel("Password", { exact: true }).fill("password");
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator('[role="alert"]:not(#__next-route-announcer__)')).toContainText("too common");
    await page.getByLabel("Password", { exact: true }).fill(password);
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page).toHaveURL(new URL("/", baseURL).href);
    await page.reload();
    const session = await page.request.get("/api/auth/session");
    expect(session.status()).toBe(200);
    expect((await session.json()).account).toMatchObject({ name: "Browser fixture", email, isAdmin: true, isOriginal: true });
    const stored = await storedSession(page);
    expect(stored).toMatchObject({ httpOnly: true, sameSite: "Lax", secure: baseURL!.startsWith("https:") });
  });

  test("sign-in failures, show/hide password, sign-out and cookie replay", async ({ page, baseURL, playwright }) => {
    await page.goto("/sign-in");
    await expect(page.getByText("Forgot your password? An admin can reset it.")).toBeVisible();
    await page.getByLabel("Email", { exact: true }).fill(email);
    await page.getByLabel("Password", { exact: true }).fill("incorrect");
    await page.getByRole("button", { name: "Show password" }).click();
    await expect(page.getByLabel("Password", { exact: true })).toHaveAttribute("type", "text");
    await page.getByRole("button", { name: "Hide password" }).click();
    await expect(page.getByLabel("Password", { exact: true })).toHaveAttribute("type", "password");
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(page.locator('[role="alert"]:not(#__next-route-announcer__)')).toContainText("Email or password is incorrect");
    await page.getByLabel("Password", { exact: true }).fill(password);
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(page).toHaveURL(new URL("/", baseURL).href);
    const cookie = await storedSession(page);
    const rail = page.getByRole("navigation", { name: "Product navigation" });
    await expect(rail.getByRole("link", { name: "Users", exact: true })).toHaveCount(1);
    const avatar = rail.getByRole("link", { name: "Browser fixture, account", exact: true });
    await expect(avatar).toHaveAttribute("href", "/settings/account");
    await avatar.focus();
    await page.keyboard.press("Tab");
    const signOut = rail.getByRole("button", { name: "Sign out", exact: true });
    await expect(signOut).toBeFocused();
    await expect(signOut).toHaveCSS("opacity", "1");
    await signOut.click();
    await expect(page).toHaveURL(new URL("/sign-in", baseURL).href);
    await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
    const replay = await playwright.request.newContext({ baseURL, extraHTTPHeaders: { cookie: `${cookie.name}=${cookie.value}` } });
    try {
      const response = await replay.get("/api/auth/session");
      expect(response.status()).toBe(401); expect(response.headers()["cache-control"]).toBe("private, no-store");
      expect((await replay.get("/api/health")).status()).toBe(200);
    } finally { await replay.dispose(); }
  });

  test("the page asked for opens after signing in, and a tap signs out where nothing hovers", async ({ browser, baseURL }) => {
    const touch = await browser.newContext({ baseURL, storageState: { cookies: [], origins: [] }, viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    const page = await touch.newPage();
    const signIn = async () => {
      await page.getByLabel("Email", { exact: true }).fill(email);
      await page.getByLabel("Password", { exact: true }).fill(password);
      await page.getByRole("button", { name: "Sign in", exact: true }).click();
    };
    try {
      await page.goto("/maps?asked=for");
      await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
      await signIn();
      await expect(page).toHaveURL(new URL("/maps?asked=for", baseURL).href);
      const signOut = page.getByRole("button", { name: "Sign out", exact: true });
      await expect(signOut).toHaveCSS("opacity", "1");
      await signOut.tap();
      // Signed out by hand, a person asked for no page.
      await expect(page).toHaveURL(new URL("/sign-in", baseURL).href);
      await page.goto(`/sign-in?next=${encodeURIComponent("//elsewhere.example/maps")}`);
      await signIn();
      await expect(page).toHaveURL(new URL("/", baseURL).href);
    } finally { await touch.close(); }
  });

  test("the page asked for opens again after a session ended, at its # too, and Back finds such a page", async ({ page, baseURL, playwright }) => {
    const at = (address: string) => expect(page).toHaveURL(new URL(address, baseURL).href);
    const settings = page.getByRole("heading", { name: "Settings", level: 1 });
    const rail = page.getByRole("navigation", { name: "Product navigation" });
    const signIn = async () => {
      await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
      await page.getByLabel("Email", { exact: true }).fill(email);
      await page.getByLabel("Password", { exact: true }).fill(password);
      await page.getByRole("button", { name: "Sign in", exact: true }).click();
    };
    // Signed out in another program, which this page hears of by its next question.
    const endElsewhere = async () => {
      await page.waitForLoadState("networkidle");
      const cookie = await storedSession(page);
      const elsewhere = await playwright.request.newContext({ baseURL, extraHTTPHeaders: { origin: new URL(baseURL!).origin, cookie: `${cookie.name}=${cookie.value}` } });
      try { expect((await elsewhere.post("/api/auth/sign-out")).ok()).toBe(true); } finally { await elsewhere.dispose(); }
    };
    await page.goto("/settings/system#sys-renderer");
    await signIn();
    await expect(settings).toBeVisible();
    await at("/settings/system#sys-renderer");
    await rail.getByRole("link", { name: "Maps", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Maps", level: 1 })).toBeVisible();
    await page.goBack();
    await expect(settings).toBeVisible();
    await at("/settings/system#sys-renderer");

    await endElsewhere();
    // The page may have asked something of its own by now, and be gone already.
    await page.evaluate(() => { void fetch("/api/settings").catch(() => {}); }).catch(() => {});
    await expect(page).toHaveURL(url => url.pathname + url.search === "/sign-in?next=%2Fsettings%2Fsystem");
    await signIn();
    await expect(settings).toBeVisible();
    await at("/settings/system#sys-renderer");

    // A link of the app names the page that is asked for next.
    await endElsewhere();
    await rail.getByRole("link", { name: "Data", exact: true }).click();
    await at("/sign-in?next=%2Fdata");
    await signIn();
    await expect(page.getByRole("heading", { name: "Data", level: 1 })).toBeVisible();
    await at("/data");
  });

  test("an unused hand-over link replaces a different account's signed-in browser", async ({ page, baseURL, playwright }) => {
    await page.goto("/sign-in");
    await page.getByLabel("Email", { exact: true }).fill(email);
    await page.getByLabel("Password", { exact: true }).fill(password);
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(page).toHaveURL(new URL("/", baseURL).href);
    await page.goto("/maps");
    await Promise.all([
      page.waitForResponse(response => response.url().endsWith("/api/settings") && response.request().method() === "PATCH"),
      page.getByRole("button", { name: "List view", exact: true }).click(),
    ]);
    await expect(page.getByRole("button", { name: "List view", exact: true })).toHaveAttribute("data-on", "true");
    const original = (await (await page.request.get("/api/auth/session")).json()).account.id;
    const cookie = await storedSession(page);
    const invitation = await page.request.post("/api/users", { headers: { origin: new URL(baseURL!).origin },
      data: { name: "Link recipient", email: `recipient-${randomUUID()}@example.test` } });
    expect(invitation.status()).toBe(201);
    const link = new URL((await invitation.json()).signInUrl);
    await page.goto(link.href);
    await expect(page.getByRole("heading", { name: "Choose your password" })).toBeVisible();
    await page.getByLabel("Password", { exact: true }).fill("paper cranes at sunrise");
    await page.getByRole("button", { name: "Set password" }).click();
    await expect(page).toHaveURL(new URL("/", baseURL).href);
    const recipient = (await (await page.request.get("/api/auth/session")).json()).account.id;
    expect(recipient).not.toBe(original);
    const rail = page.getByRole("navigation", { name: "Product navigation" });
    await expect(rail.getByRole("link", { name: "Link recipient, account", exact: true })).toHaveCount(1);
    await expect(rail.getByRole("link", { name: "Users", exact: true })).toHaveCount(0);
    await expect(rail.getByRole("link", { name: "Browser fixture, account", exact: true })).toHaveCount(0);
    await page.goto("/maps");
    await expect(page.getByRole("button", { name: "Grid view", exact: true })).toHaveAttribute("data-on", "true");
    await page.goto("/settings/general");
    await expect(page.getByLabel("Instance name", { exact: true })).toBeDisabled();
    await page.goto("/settings/account");
    await expect(page.getByLabel("Display name", { exact: true })).toHaveValue("Link recipient");
    await page.getByLabel("Display name", { exact: true }).fill("Recipient renamed");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByRole("status")).toHaveText("Saved");
    await expect(rail.getByRole("link", { name: "Recipient renamed, account", exact: true })).toHaveCount(1);
    await page.reload();
    await expect(page.getByLabel("Display name", { exact: true })).toHaveValue("Recipient renamed");
    const adminClient = await playwright.request.newContext({ baseURL, extraHTTPHeaders: { cookie: `${cookie.name}=${cookie.value}` } });
    try {
      const settings = await (await adminClient.get("/api/settings")).json();
      expect(settings.displayName).toBe("Browser fixture");
      expect(settings.viewPrefs.maps.view).toBe("list");
    } finally { await adminClient.dispose(); }
    // Used up, the link says so without a form, and the way on leads the signed-in person to the app.
    await page.goto(link.href);
    await expect(page.getByRole("heading", { name: "This sign-in link doesn’t work" })).toBeVisible();
    await expect(page.getByLabel("Password", { exact: true })).toHaveCount(0);
    expect((await (await page.request.get("/api/auth/session")).json()).account.id).toBe(recipient);
    await page.getByRole("link", { name: "Go to sign in", exact: true }).click();
    await expect(page).toHaveURL(new URL("/", baseURL).href);
  });

  test("a sign-in link's page asks before it draws a form: a living link, a dead one, and one that dies before it is sent", async ({ page, baseURL, playwright }) => {
    const origin = new URL(baseURL!).origin;
    const admin = await playwright.request.newContext({ baseURL, storageState: { cookies: [], origins: [] }, extraHTTPHeaders: { origin } });
    try {
      expect((await admin.post("/api/auth/sign-in", { data: { email, password } })).status()).toBe(200);
      const invited = await admin.post("/api/users", { data: { name: "Late recipient", email: `late-${randomUUID()}@example.test` } });
      expect(invited.status()).toBe(201);
      const { signInUrl: first, account } = await invited.json() as { signInUrl: string; account: { id: string } };
      const newer = async () => (await (await admin.post(`/api/users/${account.id}/sign-in-link`)).json()).signInUrl as string;
      const field = page.getByLabel("Password", { exact: true });
      const works = async () => {
        await expect(page.getByRole("heading", { name: "Choose your password" })).toBeVisible();
        await expect(field).toHaveValue("");
      };
      const dead = async () => {
        await expect(page.getByRole("status")).toContainText("This sign-in link doesn’t work");
        await expect(page.getByRole("status")).toContainText("It may have been used already, have expired, or been replaced by a newer one. Ask an admin for a new one.");
        await expect(field).toHaveCount(0);
      };
      const requested: string[] = [];
      page.on("request", request => requested.push(request.url()));

      // While the answer is held back there is no form to begin with.
      let release = () => {};
      const held = new Promise<void>(resolve => { release = resolve; });
      await page.route("**/api/auth/link", async route => { await held; await route.continue(); });
      await page.goto(first);
      await expect(page.getByRole("heading", { name: "Checking this sign-in link…" })).toBeVisible();
      await expect(field).toHaveCount(0);
      release();
      await works();
      await page.unroute("**/api/auth/link");

      // It dies under the open form.
      await field.fill("paper cranes at sunrise");
      const second = await newer();
      await page.getByRole("button", { name: "Set password" }).click();
      await dead();
      await expect(page.getByRole("link", { name: "Go to sign in", exact: true })).toBeFocused();

      // Another link in the same tab loads no page, and is asked about anew.
      await page.goto(second);
      await works();
      await page.goto(first);
      await dead();
      for (const address of [second.slice(0, -10), "/accept"]) { await page.goto(address); await dead(); }

      // A question that fails claims nothing: the form stands, and the link still works.
      await page.route("**/api/auth/link", route => route.abort());
      await page.goto(second);
      await works();
      await page.unroute("**/api/auth/link");
      await page.goto(first);
      await dead();
      await page.getByRole("link", { name: "Go to sign in", exact: true }).click();
      await expect(page).toHaveURL(new URL("/sign-in", baseURL).href);
      await page.goto(second);
      await field.fill("paper cranes at sunrise");
      await page.getByRole("button", { name: "Set password" }).click();
      await expect(page).toHaveURL(new URL("/", baseURL).href);
      expect((await (await page.request.get("/api/auth/session")).json()).account.id).toBe(account.id);
      expect(requested.filter(url => url.includes("dz_link_") || url.includes("secret="))).toEqual([]);
    } finally { await admin.dispose(); }
  });

  test("Account and token cards keep profile edits, password invalidation and one-time secrets consistent", async ({ page, baseURL, playwright }) => {
    const origin = new URL(baseURL!).origin;
    const other = await playwright.request.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
    const anonymous = await playwright.request.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
    try {
      expect((await other.post("/api/auth/sign-in", { headers: { origin }, data: { email, password } })).status()).toBe(200);
      await page.goto("/sign-in");
      await page.getByLabel("Email", { exact: true }).fill(email);
      await page.getByLabel("Password", { exact: true }).fill(password);
      await page.getByRole("button", { name: "Sign in", exact: true }).click();
      await expect(page).toHaveURL(new URL("/", baseURL).href);
      await page.goto("/settings#account");
      await expect(page).toHaveURL(new URL("/settings/account#account", baseURL).href);
      const column = page.getByRole("navigation", { name: "Settings" });
      const account = page.getByRole("region", { name: "Account", exact: true });
      const tokens = page.getByRole("region", { name: "API / MCP tokens", exact: true });
      await expect(account.getByRole("button", { name: "Save", exact: true })).toHaveCount(0);
      await account.getByLabel("Display name").fill("Account journey");
      await account.getByRole("button", { name: "Save", exact: true }).click();
      await expect(account.getByRole("status")).toHaveText("Saved");
      await page.reload();
      await expect(account.getByLabel("Display name")).toHaveValue("Account journey");
      const changedEmail = "renamed-entry@example.test";
      await account.getByLabel("Email", { exact: true }).fill(changedEmail);
      await account.getByRole("button", { name: "Save", exact: true }).click();
      await expect(account.getByText("Enter your current password to change your email.")).toBeVisible();
      await account.getByLabel("Current password to change email").fill("wrong");
      await account.getByRole("button", { name: "Save", exact: true }).click();
      await expect(account.getByRole("alert")).toContainText("current password");
      expect((await (await page.request.get("/api/account")).json()).account.email).toBe(email);
      await account.getByLabel("Current password to change email").fill(password);
      await account.getByRole("button", { name: "Save", exact: true }).click();
      await expect(account.getByRole("status")).toHaveText("Saved");
      expect((await anonymous.post("/api/auth/sign-in", { headers: { origin }, data: { email, password } })).status()).toBe(401);
      await column.getByRole("link", { name: "API & MCP", exact: true }).click();
      await expect(page).toHaveURL(new URL("/settings/tokens", baseURL).href);
      await tokens.getByLabel("Token name").fill("Browser CLI");
      await tokens.getByRole("button", { name: "Create token" }).click();
      const secret = await tokens.getByLabel("New token").inputValue();
      expect(secret).toMatch(/^dz_token_/);
      const bearer = { authorization: `Bearer ${secret}` };
      expect((await anonymous.get("/api/account", { headers: bearer })).status()).toBe(200);
      expect(JSON.stringify(await (await page.request.get("/api/account/tokens")).json())).not.toContain(secret);
      // The secret is shown once: leaving the tab while it shows asks first.
      await column.getByRole("link", { name: "Account", exact: true }).click();
      const leaving = page.getByRole("dialog", { name: "Unsaved changes" });
      await expect(leaving).toContainText("Discard unsaved changes?");
      await expect(leaving).toContainText("The new token will not be shown again.");
      await leaving.getByRole("button", { name: "Keep editing", exact: true }).click();
      await expect(page).toHaveURL(new URL("/settings/tokens", baseURL).href);
      await expect(tokens.getByLabel("New token")).toHaveValue(secret);
      await tokens.getByRole("button", { name: "Done", exact: true }).click();
      await expect(tokens.getByLabel("New token")).toHaveCount(0);
      await page.reload();
      await expect(tokens.getByLabel("New token")).toHaveCount(0);
      await column.getByRole("link", { name: "Account", exact: true }).click();
      await expect(leaving).toHaveCount(0);
      await account.locator("summary").click();
      await account.getByLabel("Current password", { exact: true }).fill(password);
      await account.getByLabel("New password", { exact: true }).fill("12345678");
      await account.getByRole("button", { name: "Change password", exact: true }).click();
      await expect(account.getByRole("alert")).toContainText("too common");
      const newPassword = "a different field notebook";
      await account.getByLabel("New password", { exact: true }).fill(newPassword);
      await account.getByRole("button", { name: "Change password", exact: true }).click();
      await expect(account.getByRole("status")).toHaveText("Password changed");
      expect((await page.request.get("/api/account")).status()).toBe(200);
      expect((await other.get("/api/account")).status()).toBe(401);
      expect((await anonymous.get("/api/account", { headers: bearer })).status()).toBe(200);
      await column.getByRole("link", { name: "API & MCP", exact: true }).click();
      await tokens.getByRole("button", { name: "Revoke Browser CLI" }).click();
      const confirmation = page.getByRole("dialog", { name: "Revoke Browser CLI" });
      await confirmation.getByRole("button", { name: "Revoke token", exact: true }).click();
      await expect(confirmation).toHaveCount(0);
      await expect(tokens.getByText("Revoked", { exact: true })).toBeVisible();
      expect((await anonymous.get("/api/account", { headers: bearer })).status()).toBe(401);
      // Restore the entry fixture for subsequent delegated journeys.
      expect((await page.request.patch("/api/account", { headers: { origin }, data: { name: "Browser fixture", email, currentPassword: newPassword } })).status()).toBe(200);
      expect((await page.request.post("/api/account/password", { headers: { origin }, data: { currentPassword: newPassword, password } })).status()).toBe(200);
    } finally { await other.dispose(); await anonymous.dispose(); }
  });

  test("Users invitations, reset links, role changes and duplicate reactivation", async ({ page, baseURL, browser }) => {
    const origin = new URL(baseURL!).origin;
    await page.goto("/sign-in");
    await page.getByLabel("Email", { exact: true }).fill(email);
    await page.getByLabel("Password", { exact: true }).fill(password);
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(page).toHaveURL(new URL("/", baseURL).href);
    await page.goto("/users");
    const self = page.getByRole("button", { name: /Browser fixture.*You/ });
    // Each column's heading stands over its values: the person, email, role,
    // status and last sign-in start at the same left edge in both rows.
    const lefts = (row: Locator) => row.evaluate(element =>
      [...element.children].slice(0, 5).map(cell => Math.round(cell.getBoundingClientRect().left)));
    expect(await lefts(self)).toEqual(await lefts(page.getByText("Last sign-in", { exact: true }).locator("..")));
    await self.click();
    const ownRow = self.locator("..");
    await expect(ownRow.getByRole("button", { name: "Deactivate", exact: true })).toHaveCount(0);
    await expect(ownRow.getByRole("button", { name: "Remove admin", exact: true })).toHaveCount(0);
    await ownRow.getByRole("link", { name: "Change password" }).click();
    await expect(page.locator("details#password")).toHaveAttribute("open", "");
    await page.goto("/users");
    const name = "Invited browser user", recipientEmail = `users-${randomUUID()}@example.test`;
    await page.getByRole("button", { name: "Invite", exact: true }).click();
    const form = page.getByRole("form", { name: "Invite user" });
    await form.getByLabel("Name", { exact: true }).fill(name);
    await form.getByLabel("Email", { exact: true }).fill(recipientEmail);
    await expect(form.locator("..").getByText("Dezfil sends no email. Next you get a sign-in link to pass on yourself.", { exact: true })).toBeVisible();
    await form.getByRole("button", { name: "Create account" }).click();
    await expect(page.getByRole("status").filter({ hasText: `${name} is invited. Give them the sign-in link.` })).toBeVisible();
    await expect(page.getByRole("button", { name: "Copy link", exact: true })).toBeFocused();
    await expect(page.getByText("Copy this link now and give it to Invited yourself. It will not be shown again.", { exact: true })).toBeVisible();
    const link = await page.getByLabel("Sign-in link").inputValue();
    await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
    await page.getByRole("button", { name: "Copy link", exact: true }).click();
    await expect(page.getByRole("button", { name: "Copied", exact: true })).toBeVisible();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(link);
    await page.getByRole("button", { name: "Done", exact: true }).click();
    await expect(page.getByLabel("Sign-in link")).toHaveCount(0);
    const recipientContext = await browser.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
    const recipient = await recipientContext.newPage();
    try {
      await recipient.goto(link);
      await recipient.getByLabel("Password", { exact: true }).fill(password);
      await recipient.getByRole("button", { name: "Set password" }).click();
      await expect(recipient).toHaveURL(new URL("/", baseURL).href);
      const account = (await (await recipient.request.get("/api/account")).json()).account;
      expect((await recipient.request.get("/api/users")).status()).toBe(403);
      // What each page asks the API for: a member's asks for nobody, an admin's reads the list.
      const lists = (of: Page) => { const asked: string[] = []; of.on("request", request => { if (new URL(request.url()).pathname.startsWith("/api/users")) asked.push(request.url()); }); return asked; };
      const askedByMember = lists(recipient), askedByAdmin = lists(page);
      await recipient.goto("/users");
      await expect(recipient.getByText("Only admins can see this page.", { exact: true })).toBeVisible();
      await recipient.waitForLoadState("networkidle");
      expect(askedByMember).toEqual([]);
      await recipient.getByRole("link", { name: "Go to Home", exact: true }).click();
      await expect(recipient).toHaveURL(new URL("/", baseURL).href);
      const token = await (await recipient.request.post("/api/account/tokens", { headers: { origin }, data: { name: "Users browser CLI" } })).json();
      await page.reload();
      const rowButton = page.getByRole("button", { name: new RegExp(name) });
      await rowButton.click();
      expect(askedByAdmin).not.toEqual([]);
      const row = rowButton.locator("..");
      const said = (words: string) => expect(page.getByRole("status").filter({ hasText: `${name} ${words}` })).toBeVisible();
      await row.getByRole("button", { name: "Make admin", exact: true }).click();
      await said("is now an admin."); await expect(rowButton).toContainText("Admin");
      await page.getByRole("button", { name: "Undo", exact: true }).click();
      await said("is no longer an admin."); await expect(rowButton).toContainText("Member");
      await expect(page.getByRole("button", { name: "Undo", exact: true })).toHaveCount(0);
      await expect(page.getByRole("textbox", { name: "Search users", exact: true })).toBeFocused();
      await row.getByRole("button", { name: "Reset password", exact: true }).click();
      await expect(row.getByText("The current password, earlier links and browser sessions stop working, and any AI key of theirs is removed. When the link is used, API tokens and assistant work end too.")).toBeVisible();
      await row.getByRole("button", { name: "Reset password", exact: true }).click();
      const resetLink = await row.getByLabel("Sign-in link").inputValue();
      expect((await recipient.request.get("/api/account")).status()).toBe(401);
      expect((await recipient.request.get("/api/account", { headers: { authorization: `Bearer ${token.secret}` } })).status()).toBe(200);
      await row.getByRole("button", { name: "Done", exact: true }).click();
      await recipient.goto(resetLink);
      await recipient.getByLabel("Password", { exact: true }).fill("marigold");
      await recipient.getByRole("button", { name: "Set password" }).click();
      await expect(recipient).toHaveURL(new URL("/", baseURL).href);
      expect((await (await recipient.request.get("/api/account")).json()).account.id).toBe(account.id);
      // The used link ended the token for good, as the reset said it would: reactivating brings no credential back.
      expect((await recipient.request.get("/api/account", { headers: { authorization: `Bearer ${token.secret}` } })).status()).toBe(401);
      await row.getByRole("button", { name: "Deactivate", exact: true }).click();
      await row.getByRole("button", { name: "Deactivate", exact: true }).click();
      await expect(rowButton).toContainText("Deactivated");
      expect((await recipient.request.get("/api/account", { headers: { authorization: `Bearer ${token.secret}` } })).status()).toBe(401);
      const count = (await (await page.request.get("/api/users")).json()).users.length;
      await page.getByRole("button", { name: "Invite", exact: true }).click();
      await form.getByLabel("Name", { exact: true }).fill("Duplicate");
      await form.getByLabel("Email", { exact: true }).fill(recipientEmail.toUpperCase());
      await form.getByRole("button", { name: "Create account" }).click();
      await expect(page.locator('[role="alert"]:not(#__next-route-announcer__)')).toContainText("deactivated");
      await page.getByRole("button", { name: "Reactivate existing account" }).click();
      await expect(rowButton).toContainText("Active");
      const restored = (await (await page.request.get("/api/users")).json()).users;
      expect(restored).toHaveLength(count);
      expect(restored.find((user: { id: string }) => user.id === account.id).status).toBe("active");
      expect((await recipient.request.get("/api/account", { headers: { authorization: `Bearer ${token.secret}` } })).status()).toBe(401);
      expect((await recipient.request.get("/api/account")).status()).toBe(401);
    } finally { await recipientContext.close(); }
  });

});
