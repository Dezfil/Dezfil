import { test, expect } from "@playwright/test";
import { closeAll, createMapWithLayer, createProject, expectNotFoundPage, invitePerson, runTag, share, uploadSentinel, type Person } from "./sharing-support";

// Real keyboard, focus, navigation and pixels belong to this browser proof.
// Run on an isolated instance. Its API fixtures use no production data.
for (const role of ["viewer", "editor"] as const) for (const frozen of [false, true]) {
  test(`${role} leaves from the bundle and home${frozen ? " under a frozen owner" : ""}`, async ({ browser, request, baseURL }, info) => {
    const people: Person[] = [];
    const tag = runTag();
    try {
      const owner = await invitePerson(browser, request, baseURL!, "Owner", tag);
      const member = await invitePerson(browser, request, baseURL!, "Member", tag);
      const other = await invitePerson(browser, request, baseURL!, "Hidden", tag);
      people.push(owner, member, other);
      const independentName = `Independent ${tag}`;
      const independent = await createProject(owner, independentName);
      await share(owner, independent, member, "viewer");
      const fixtures = [];
      for (const entrance of ["grid", "list", "home"] as const) {
        const name = `${entrance} survey ${tag}`;
        const id = await createProject(owner, name);
        await share(owner, id, member, role); await share(owner, id, other, "viewer");
        let ownMap: string | undefined;
        if (role === "editor") {
          const response = await member.api.post("/api/maps", { data: { name: `Own ${entrance} ${tag}`, projectId: id } });
          expect(response.status()).toBe(201); ownMap = (await response.json()).id;
        }
        fixtures.push({ entrance, name, id, ownMap });
      }
      const ownerPage = await owner.context.newPage();
      await ownerPage.goto("/projects");
      await expect(ownerPage.getByRole("button", { name: `Export ${fixtures[0].name}`, exact: true })).toBeAttached();
      await expect(ownerPage.getByRole("button", { name: /^Leave / })).toHaveCount(0);
      await ownerPage.goto(`/projects/${fixtures[0].id}`);
      await ownerPage.getByRole("button", { name: "More", exact: true }).click();
      await expect(ownerPage.getByRole("menuitem", { name: "Delete project" })).toBeVisible();
      await expect(ownerPage.getByRole("menuitem", { name: "Leave project" })).toHaveCount(0);
      await ownerPage.screenshot({ path: info.outputPath("owner-without-leave.png") });
      if (frozen) expect((await request.patch(`/api/users/${owner.id}`, { data: { status: "deactivated" } })).status()).toBe(200);
      const page = await member.context.newPage();
      for (const { entrance, name, id, ownMap } of fixtures) {
        let submissions = 0;
        const count = (req: { method(): string; url(): string }) => { if (req.method() === "POST" && new URL(req.url()).pathname === `/api/projects/${id}/leave`) submissions++; };
        page.on("request", count);
        await page.goto(entrance === "home" ? `/projects/${id}` : "/projects");
        if (entrance !== "home") await page.getByRole("button", { name: entrance === "grid" ? "Grid view" : "List view", exact: true }).click();
        else {
          await expect(page.locator(`[data-role-line="${role}"]`)).toContainText(owner.name);
          await expect(page.locator("[data-members-line]")).toHaveCount(0);
          await expect(page.getByText(other.name, { exact: false })).toHaveCount(0);
          // Why nobody can add to it, only while its owner is deactivated.
          const readOnly = page.locator("[data-project-read-only]");
          if (frozen) {
            await expect(readOnly).toHaveText(`Read-only for now. ${owner.name}’s account is deactivated, so nobody can change their maps and workflows or add to this project. ${
              role === "editor" ? "You can still open the maps and run the workflows." : "You can still open the maps."}`);
          } else await expect(readOnly).toHaveCount(0);
        }
        const opener = page.getByRole("button", { name: entrance === "home" ? "More" : `Leave ${name}`, exact: true });
        const open = async () => {
          await opener.focus(); await page.keyboard.press("Enter");
          if (entrance === "home") {
            const item = page.getByRole("menuitem", { name: "Leave project", exact: true });
            await expect(item).toBeFocused(); await page.keyboard.press("Enter");
          }
        };
        await open();
        const dialog = page.getByRole("dialog", { name: "Leave project", exact: true });
        await expect(dialog).toBeFocused();
        await expect(dialog).toContainText(`Leave ${name}?`);
        await expect(dialog).toContainText("You will no longer see this project or work you could access only through it. Its owner can add you again.");
        const kept = "What you created here stays yours and stays in the project. You still find it in your own lists.";
        if (ownMap) await expect(dialog).toContainText(kept); else await expect(dialog).not.toContainText(kept);
        expect(submissions).toBe(0);
        await page.screenshot({ path: info.outputPath(`${entrance}-confirmation.png`) });
        await page.keyboard.press("Tab"); await expect(dialog.getByRole("button", { name: "Cancel", exact: true })).toBeFocused();
        await page.keyboard.press("Shift+Tab"); await expect(dialog.getByRole("button", { name: "Leave project", exact: true })).toBeFocused();
        await page.keyboard.press("Tab"); await expect(dialog.getByRole("button", { name: "Cancel", exact: true })).toBeFocused();
        await page.keyboard.press("Enter"); await expect(dialog).toHaveCount(0); await expect(opener).toBeFocused();
        expect(submissions).toBe(0);
        await open(); await page.keyboard.press("Escape"); await expect(dialog).toHaveCount(0); await expect(opener).toBeFocused();
        expect(submissions).toBe(0);
        await open(); await dialog.getByRole("button", { name: "Leave project", exact: true }).focus(); await page.keyboard.press("Enter");
        await expect(page).toHaveURL(/\/projects$/);
        const notice = page.locator("[data-project-notice]");
        await expect(notice.getByRole("status")).toHaveText(`You left ${name}.${ownMap ? " Your own work stays in it, and you still find it in Maps." : ""}`);
        await expect(notice.getByRole("link", { name: "Open Maps", exact: true })).toHaveCount(ownMap ? 1 : 0);
        await expect(page.getByRole("button", { name: `Leave ${name}`, exact: true })).toHaveCount(0);
        expect(submissions).toBe(1);
        if (entrance !== "home") await expect(page.getByRole("textbox", { name: "Search projects", exact: true })).toBeFocused();
        expect((await member.api.get(`/api/projects/${id}`)).status()).toBe(404);
        if (ownMap) expect(await (await member.api.get(`/api/maps/${ownMap}`)).json()).toMatchObject({ projectId: id });
        await page.screenshot({ path: info.outputPath(`${entrance}-departed.png`) });
        await notice.getByRole("button", { name: "Dismiss", exact: true }).focus(); await page.keyboard.press("Enter");
        await expect(notice).toHaveCount(0);
        await expect(page.getByRole("heading", { name: "Projects", level: 1 })).toBeFocused();
        expect((await page.goto(`/projects/${id}`))?.status()).toBe(404);
        await expectNotFoundPage(page, "project");
        await expect(page.getByRole("button", { name: "More", exact: true })).toHaveCount(0);
        await page.goto("/maps");
        await page.getByRole("button", { name: "Filter by project", exact: true }).click();
        await expect(page.getByRole("menuitem").filter({ hasText: name })).toHaveCount(0);
        await expect(page.getByRole("menuitem").filter({ hasText: independentName })).toBeVisible();
        await page.keyboard.press("Escape");
        if (ownMap) await expect(page.getByText(`Own ${entrance} ${tag}`, { exact: true })).toBeVisible();
        await page.goto(`/projects/${independent}`);
        await expect(page.getByRole("heading", { name: independentName, exact: true })).toBeVisible();
        await expect(page.locator('[data-role-line="viewer"]')).toContainText(owner.name);
        page.off("request", count);
      }
    } finally { await closeAll(people); }
  });
}

test("names the maps that lose data, and tells a broken or a lost answer as what is stored", async ({ browser, request, baseURL }) => {
  const people: Person[] = [];
  const tag = runTag();
  try {
    const owner = await invitePerson(browser, request, baseURL!, "Owner", tag);
    const member = await invitePerson(browser, request, baseURL!, "Member", tag);
    people.push(owner, member);
    const counts = await uploadSentinel(owner, `counts_${tag}`, "owners");
    const roads = await uploadSentinel(owner, `roads_${tag}`, "owners");
    const name = `Cycling ${tag}`;
    const id = await createProject(owner, name, { addTables: [counts.id, roads.id] });
    const second = await createProject(owner, `Second ${tag}`, { addTables: [roads.id] });
    for (const project of [id, second]) await share(owner, project, member, "viewer");
    const reads = (table: string) => [{ name: "Points", sql: `SELECT * FROM ${owner.sqlName}.${table}` }];
    await createMapWithLayer(member, `Gaps ${tag}`, reads(`counts_${tag}`));
    // The second project shares its data as well.
    await createMapWithLayer(member, `Streets ${tag}`, reads(`roads_${tag}`));

    const page = await member.context.newPage();
    await page.goto(`/projects/${id}`);
    const dialog = page.getByRole("dialog", { name: "Leave project", exact: true });
    const leave = dialog.getByRole("button", { name: "Leave project", exact: true });
    const failure = dialog.getByRole("alert");
    await page.getByRole("button", { name: "More", exact: true }).click();
    await page.getByRole("menuitem", { name: "Leave project", exact: true }).click();
    await expect(dialog.locator("[data-losing]")).toHaveText(`Gaps ${tag} uses data that only this project shares with you, so you will lose it there.`);

    const broken = { status: 500, contentType: "application/json", body: JSON.stringify({ error: { code: "internal", message: "Something went wrong." } }) };
    await page.route(`**/api/projects/${id}/leave`, (route) => route.fulfill(broken));
    await leave.click();
    await expect(failure).toHaveText(`You’re still in ${name}. Leaving it didn’t work, so try again.`);

    await page.route(`**/api/projects/${id}`, (route) => route.abort());
    await leave.click();
    await expect(failure).toHaveText("Couldn’t confirm that you left. Check your connection, then try again.");
    expect((await member.api.get(`/api/projects/${id}`)).status()).toBe(200);

    // The server stores it, and its answer never arrives.
    await page.unroute(`**/api/projects/${id}`);
    await page.route(`**/api/projects/${id}/leave`, async (route) => { await route.fetch(); await route.abort(); });
    await leave.click();
    await expect(page).toHaveURL(/\/projects$/);
    await expect(page.locator("[data-project-notice]").getByRole("status")).toHaveText(`You left ${name}.`);
    expect((await member.api.get(`/api/projects/${id}`)).status()).toBe(404);
  } finally { await closeAll(people); }
});
