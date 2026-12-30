import { test, expect, type Page } from "@playwright/test";
import { closeAll, createProject, invitePerson, runTag, share, type Person } from "./sharing-support";
import { deletionControl } from "./deletion-support";

/** How the server answered: 200 when it is through, 202 when it goes on. The
 * body is left alone, since a browser may drop it once the page has read it. */
const answered = (page: Page, method: string, pathname: string) =>
  page.waitForResponse(response => response.request().method() === method && new URL(response.url()).pathname === pathname).then(response => response.status());
const says = (page: Page, words: string) => page.getByRole("status").filter({ hasText: words });
/** What becomes of a deletion, which the page follows without a reload. */
const isDeleted = (page: Page, name: string, what = "account") => expect(says(page, `${name}’s ${what} is deleted.`)).toBeVisible({ timeout: 30_000 });

test("Users requires separate deactivation, exact email and a fresh private-count preview", async ({ page, browser, request, baseURL }, info) => {
  const people: Person[] = [], tag = runTag();
  try {
    const target = await invitePerson(browser, request, baseURL!, "Departing", tag), member = await invitePerson(browser, request, baseURL!, "Hidden", tag);
    people.push(target, member);
    expect((await request.patch(`/api/users/${target.id}`, { data: { isAdmin: true } })).status()).toBe(200);
    const privateName = `Private project ${tag}`, project = await createProject(target, privateName);
    await share(target, project, member, "viewer");
    expect((await target.api.post("/api/maps", { data: { name: `Private map ${tag}`, projectId: project } })).status()).toBe(201);
    await page.goto("/users");
    const me = (await (await request.get("/api/account")).json()).account;
    const own = page.getByRole("button", { name: new RegExp(`${me.name}.*You`) });
    await own.click(); await expect(page.getByRole("link", { name: "Change password", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Delete account", exact: true })).toHaveCount(0);
    const row = page.getByRole("button", { name: new RegExp(target.email) });
    await row.click(); await expect(page.getByRole("button", { name: "Delete account", exact: true })).toHaveCount(0);
    await page.getByRole("button", { name: "Deactivate", exact: true }).click();
    await page.getByRole("button", { name: "Deactivate", exact: true }).click();
    const opener = page.getByRole("button", { name: "Delete account", exact: true });
    await expect(page.getByRole("button", { name: "Reactivate", exact: true })).toBeVisible();
    await expect(opener).toHaveAttribute("data-variant", "danger");
    await opener.focus(); await page.keyboard.press("Enter");
    const dialog = page.getByRole("dialog", { name: "Delete account", exact: true });
    const input = dialog.getByRole("textbox", { name: "The account's email", exact: true });
    const submit = dialog.getByRole("button", { name: "Delete account", exact: true });
    await expect(dialog).toBeFocused(); await expect(input).toBeVisible();
    await expect(dialog).toContainText("1 map"); await expect(dialog).toContainText("1 project"); await expect(dialog).toContainText("1 other person loses access to shared work.");
    await expect(dialog).not.toContainText(privateName); await expect(dialog).not.toContainText(member.name);
    await expect(dialog).not.toContainText(`Private map ${tag}`);
    await expect(dialog).toContainText("Everything the account owns is deleted with it. This cannot be undone.");
    await expect(dialog).not.toContainText("published");
    await expect(dialog).toContainText("To keep this person’s work for the team, leave the account deactivated.");
    await expect(submit).toBeDisabled();
    for (const wrong of [target.email.toUpperCase(), `${target.email} `]) { await input.fill(wrong); await expect(submit).toBeDisabled(); }
    await input.fill(target.email); await expect(submit).toBeEnabled();
    await submit.focus(); await page.keyboard.press("Tab"); await expect(input).toBeFocused();
    await page.keyboard.press("Shift+Tab"); await expect(submit).toBeFocused();
    await dialog.getByRole("button", { name: "Keep deactivated", exact: true }).click(); await expect(opener).toBeFocused();
    await opener.click(); await page.keyboard.press("Escape"); await expect(opener).toBeFocused();
    expect((await request.get("/api/users")).status()).toBe(200);
    await opener.click(); await input.fill(target.email);
    expect((await request.patch(`/api/users/${target.id}`, { data: { status: "active" } })).status()).toBe(200);
    expect((await request.patch(`/api/users/${target.id}`, { data: { status: "deactivated" } })).status()).toBe(200);
    await submit.click(); await expect(dialog.getByRole("alert")).toBeVisible(); await expect(submit).toBeDisabled();
    expect((await (await request.get("/api/users")).json()).deletions).toHaveLength(0);
    await dialog.getByRole("button", { name: "Review again", exact: true }).click();
    await expect(input).toHaveValue(""); await expect(submit).toBeDisabled(); await input.fill(target.email);
    await page.screenshot({ path: info.outputPath("counts-and-email.png") });
    const accepted = answered(page, "DELETE", `/api/users/${target.id}`);
    await submit.click(); expect([200, 202]).toContain(await accepted); await expect(dialog).toHaveCount(0);
    await expect(page.getByRole("textbox", { name: "Search users", exact: true })).toBeFocused();
    await isDeleted(page, target.name);
    expect((await (await request.get("/api/users")).json()).deletions.some((d: { account?: { id: string } }) => d.account?.id === target.id)).toBe(false);
    await expect(row).toHaveCount(0);
    await page.screenshot({ path: info.outputPath("completed.png") });
  } finally { await closeAll(people); }
});

test("Users deletes invitations without typing and empty accounts without work copy", async ({ page, browser, request, baseURL }, info) => {
  const tag = runTag(), people: Person[] = [];
  try {
    const empty = await invitePerson(browser, request, baseURL!, "Empty", tag); people.push(empty);
    expect((await request.patch(`/api/users/${empty.id}`, { data: { status: "deactivated" } })).status()).toBe(200);
    const name = `Invitation ${tag}`, email = `invitation-${tag}@example.test`;
    const invitation = await request.post("/api/users", { data: { name, email } }); expect(invitation.status()).toBe(201);
    await page.goto("/users"); await page.getByRole("button", { name: new RegExp(email) }).click();
    await page.getByRole("button", { name: "Delete invitation", exact: true }).click();
    const invitationDialog = page.getByRole("dialog", { name: "Delete invitation", exact: true });
    await expect(invitationDialog).toContainText(`Delete ${name}’s invitation?`);
    await expect(invitationDialog).toContainText("Their sign-in link stops working. Nothing else is lost.");
    await expect(invitationDialog.getByRole("textbox")).toHaveCount(0); await expect(invitationDialog.locator("[data-deletion-totals]")).toHaveCount(0);
    await page.screenshot({ path: info.outputPath("invitation.png") });
    await invitationDialog.getByRole("button", { name: "Delete invitation", exact: true }).click();
    await isDeleted(page, name, "invitation");
    const dialog = page.getByRole("dialog", { name: "Delete account", exact: true });
    await page.getByRole("button", { name: new RegExp(empty.email) }).click(); await page.getByRole("button", { name: "Delete account", exact: true }).click();
    await expect(dialog).toContainText("The account owns nothing"); await expect(dialog).toContainText("This cannot be undone.");
    await expect(dialog.locator("[data-deletion-totals]")).toHaveCount(0); await expect(dialog).not.toContainText("lose access");
    await expect(dialog).not.toContainText("leave the account deactivated");
    await expect(dialog.getByRole("button", { name: "Delete account", exact: true })).toBeDisabled();
    await page.screenshot({ path: info.outputPath("empty.png") });
    const accepted = answered(page, "DELETE", `/api/users/${empty.id}`);
    await dialog.getByRole("textbox").fill(empty.email); await dialog.getByRole("button", { name: "Delete account", exact: true }).click();
    expect([200, 202]).toContain(await accepted); await expect(dialog).toHaveCount(0);
    await isDeleted(page, empty.name);
    await expect(page.getByText(empty.email, { exact: true })).toHaveCount(0);
  } finally { await closeAll(people); }
});

test("Users follows a deletion that runs, across a reload, and offers Finish deleting only over one that got stuck", async ({ page, browser, request, baseURL }, info) => {
  const target = await invitePerson(browser, request, baseURL!, "Retry", runTag()); let held = false;
  // Keep evidence of a transient false success even after its line is gone.
  const observeCompletion = () => page.evaluateHandle(text => {
    const seen = { completed: false };
    const check = () => { if (Array.from(document.querySelectorAll('[role="status"]')).some(node => node.textContent === text)) seen.completed = true; };
    new MutationObserver(check).observe(document, { childList: true, subtree: true, characterData: true });
    check(); return seen;
  }, `${target.name}’s account is deleted.`);
  const row = page.locator("[data-deletion]").filter({ hasText: target.email });
  const running = says(page, `${target.name}’s account is being deleted. You can leave this page.`);
  const finishButton = page.getByRole("button", { name: "Finish deleting", exact: true });
  const find = async () => (await (await request.get("/api/users")).json()).deletions.find((d: { account?: { id: string } }) => d.account?.id === target.id);
  try {
    expect((await request.patch(`/api/users/${target.id}`, { data: { status: "deactivated" } })).status()).toBe(200);
    await deletionControl({ command: "hold", accountId: target.id }); held = true;
    await deletionControl({ command: "compaction", fail: true });
    await page.goto("/users"); await page.getByRole("button", { name: new RegExp(target.email) }).click();
    await page.getByRole("button", { name: "Delete account", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Delete account", exact: true });
    const accepting = await observeCompletion();
    const accepted = answered(page, "DELETE", `/api/users/${target.id}`);
    await dialog.getByRole("textbox").fill(target.email); await dialog.getByRole("button", { name: "Delete account", exact: true }).click();
    expect(await accepted).toBe(202);
    await expect(dialog).toHaveCount(0); await expect(running).toBeVisible();
    expect((await accepting.jsonValue()).completed, "pending acceptance must never say that it is deleted").toBe(false);
    await accepting.dispose();
    await page.reload(); await expect(running).toBeVisible(); await expect(page.getByText(/^Being deleted · \d+$/)).toBeVisible();
    await expect(row).toContainText("Deleting · waiting for 1 running job");
    await expect(row.getByRole("button")).toHaveCount(0); await expect(finishButton).toHaveCount(0);
    await page.screenshot({ path: info.outputPath("running.png") });
    const pending = await observeCompletion();
    // Finishing one that runs joins it, by the same identifier.
    const { id } = await find(), joined = await request.post(`/api/users/deletions/${id}/finish`);
    expect([joined.status(), await joined.json()]).toEqual([202, { id, state: "pending" }]);
    await deletionControl({ command: "release", accountId: target.id }); held = false;
    // The page learns by itself that it stopped.
    await expect(row).toContainText("Deletion unfinished"); await expect(running).toHaveCount(0);
    expect((await find()).state).toBe("needs-retry");
    expect((await pending.jsonValue()).completed, "failed cleanup must never say that it is deleted").toBe(false);
    await pending.dispose();
    await page.reload(); await expect(row).toContainText("Deletion unfinished");
    const unfinished = await observeCompletion();
    const note = page.getByRole("alert").filter({ hasText: `${target.name}’s account could not be deleted completely.` });
    await expect(note.getByRole("button", { name: "Finish deleting", exact: true })).toBeVisible(); await expect(finishButton).toHaveCount(1);
    const retried = answered(page, "POST", `/api/users/deletions/${id}/finish`);
    await finishButton.click(); expect(await retried).toBe(202);
    await expect(note).toBeVisible(); await expect(finishButton).toBeEnabled();
    await page.screenshot({ path: info.outputPath("unfinished.png") });
    expect((await unfinished.jsonValue()).completed, "unfinished retry must never say that it is deleted").toBe(false);
    await unfinished.dispose();
    await deletionControl({ command: "compaction", fail: false });
    await finishButton.click();
    await isDeleted(page, target.name);
    await expect(row).toHaveCount(0); await expect(note).toHaveCount(0);
    await expect(page.getByRole("textbox", { name: "Search users", exact: true })).toBeFocused();
  } finally {
    if (held) await deletionControl({ command: "release", accountId: target.id });
    await deletionControl({ command: "compaction", fail: false }); await target.context.close();
  }
});
