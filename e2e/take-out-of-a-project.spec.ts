import { test, expect, type Page } from "@playwright/test";
import { closePages, FRAMES, person } from "./phone-page-support";
import { closeAll, createMapWithLayer, createProject, invitePerson, runTag, share, uploadSentinel, type Person } from "./sharing-support";

// Taking something out of a project, by the person it belongs to and by the
// project's owner: the question, what it names to whom, the focus and Undo.
test("a dataset and a map leave a project and come back, and nobody reads of what they may not see", async ({ browser, request, baseURL }) => {
  const people: Person[] = [], tag = runTag();
  try {
    const owner = await invitePerson(browser, request, baseURL!, "Olga", tag), member = await invitePerson(browser, request, baseURL!, "Mia", tag);
    people.push(owner, member);
    const name = `Survey ${tag}`, project = await createProject(owner, name);
    await share(owner, project, member, "editor");
    const roads = await uploadSentinel(member, `roads_${tag}`, "Mia's");
    const sql = (person: Person) => `SELECT * FROM ${person === member ? "" : `${member.sqlName}.`}"${roads.name}"`;
    const map = async (person: Person, title: string) => (await createMapWithLayer(person, `${title} ${tag}`, [{ name: "Roads", sql: sql(person) }])).id;
    const crossings = await map(member, "Crossings");
    await map(member, "Mia alone");
    const read = await (await member.api.get(`/api/maps/${crossings}`)).json();
    expect((await member.api.patch(`/api/projects/${project}/members`, { data: { addTables: [roads.id], addMaps: [crossings], expectedRevisions: { [`map:${crossings}`]: read.editRevision } } })).status()).toBe(200);
    await map(owner, "Olga alone");

    const ask = async (page: Page, thing: string) => {
      const button = page.getByRole("button", { name: `Take out of the project: ${thing}`, exact: true });
      await button.focus();
      await page.keyboard.press("Enter");
      return page.getByRole("dialog", { name: `Take ${thing} out of a project`, exact: true });
    };
    const says = (page: Page) => page.locator("[data-project-notice]").getByRole("status");
    const undo = (page: Page) => page.getByRole("button", { name: "Undo", exact: true });
    const places = async (person: Person) => (await (await person.api.get(`/api/projects/${project}/members`)).json()) as { maps: unknown[]; tables: unknown[] };

    // Mia, on the project's page: the dataset, by the keyboard alone.
    const mia = await member.context.newPage();
    await mia.goto(`/projects/${project}`);
    let question = await ask(mia, roads.name);
    await expect(question.locator("strong")).toHaveText(`Take ${roads.name} out of ${name}?`);
    await expect(question.locator("p").first()).toHaveText("People who rely on this project may no longer be able to open it. Nothing is deleted: the dataset stays yours, and stays in any other project it is in.");
    await expect(question.getByRole("listitem")).toHaveText([`Crossings ${tag}Map`, `Mia alone ${tag}Map`]);
    await mia.keyboard.press("Escape");
    await expect(question).toHaveCount(0);
    await expect(mia.getByRole("button", { name: `Take out of the project: ${roads.name}`, exact: true })).toBeFocused();
    expect((await places(member)).tables).toHaveLength(1);
    question = await ask(mia, roads.name);
    await question.getByRole("button", { name: "Take it out", exact: true }).click();
    await expect(says(mia)).toHaveText(`${roads.name} taken out of ${name}.`);
    await expect(mia.getByRole("button", { name: `Take out of the project: ${roads.name}`, exact: true })).toHaveCount(0);
    await expect(undo(mia)).toBeFocused();
    expect((await owner.api.get(`/api/tables/${roads.id}`)).status()).toBe(404);
    await mia.keyboard.press("Enter");
    await expect(says(mia)).toHaveText(`${roads.name} is back in ${name}.`);
    await expect(mia.getByRole("button", { name: `Take out of the project: ${roads.name}`, exact: true })).toBeVisible();
    await expect(mia.getByRole("heading", { name, exact: true })).toBeFocused();
    expect((await owner.api.get(`/api/tables/${roads.id}`)).status()).toBe(200);

    // Olga, on Data and on Maps: nothing of Mia's own map, and no way back.
    const olga = await owner.context.newPage();
    await olga.goto("/data");
    question = await ask(olga, roads.name);
    await expect(question.locator("p").first()).toHaveText("People who rely on this project may no longer be able to open it. Nothing is deleted: the dataset stays Mia’s, and stays in any other project it is in. You can’t put it back yourself.");
    await expect(question.getByRole("listitem")).toHaveText([`Crossings ${tag}Map`, `Olga alone ${tag}Map`]);
    await question.getByRole("button", { name: "Cancel", exact: true }).click();
    await olga.goto("/maps");
    question = await ask(olga, `Crossings ${tag}`);
    await question.getByRole("button", { name: "Take it out", exact: true }).click();
    await expect(says(olga)).toHaveText(`Crossings ${tag} taken out of ${name}.`);
    await expect(undo(olga)).toHaveCount(0);
    await expect(olga.getByRole("link", { name: `Open Crossings ${tag}`, exact: true })).toHaveCount(0);
    expect((await member.api.get(`/api/maps/${crossings}`)).status()).toBe(200);

    // Mia files it again: the filing window says where it is, and leads to the question.
    await mia.goto("/data");
    await mia.getByRole("button", { name: `Add to a project: ${roads.name}`, exact: true }).click();
    const filing = mia.getByRole("dialog");
    await expect(filing.locator("[data-in-project]")).toContainText(`In ${name}.`);
    await filing.getByRole("button", { name: "Take it out", exact: true }).click();
    await expect(mia.getByRole("dialog", { name: `Take ${roads.name} out of a project`, exact: true })).toBeVisible();
    await expect(filing).toHaveCount(1);
  } finally {
    await closeAll(people);
  }
});

// Under a finger nothing brings a card's buttons out, and a phone has no room
// for every column of the list: the button is there from the start, beside the
// name of what it takes out.
for (const frame of FRAMES) {
  test(`a dataset leaves a project under a finger at ${frame.width}`, async ({ browser, request, baseURL }) => {
    const people: Person[] = [], tag = runTag();
    try {
      const owner = await invitePerson(browser, request, baseURL!, "Olga", tag);
      people.push(owner);
      const name = `Survey of the harbour roads ${tag}`, roads = await uploadSentinel(owner, `roads_${tag}`, "Olga's");
      const project = await createProject(owner, name, { addTables: [roads.id] });
      const page = await person(browser, baseURL!, frame, { storageState: await owner.context.storageState() });
      await page.goto(`/projects/${project}`);
      const button = page.getByRole("button", { name: `Take out of the project: ${roads.name}`, exact: true });
      for (const view of ["Grid view", "List view"]) {
        await page.getByRole("button", { name: view, exact: true }).tap({ timeout: 60_000 });
        await button.scrollIntoViewIfNeeded();
        await expect.poll(() => button.evaluate((el) => {
          let seen = 1;
          for (let up: Element | null = el; up; up = up.parentElement) seen *= Number(getComputedStyle(up).opacity);
          return seen;
        }), view).toBe(1);
        const box = (await button.boundingBox())!, word = (await page.locator('[data-section="dataset"]').getByText(roads.name, { exact: true }).boundingBox())!;
        expect(Math.min(box.width, box.height), view).toBeGreaterThanOrEqual(34);
        expect(word.width, view).toBeGreaterThan(60);
        // What stands in the row does not stand under the button.
        const under = await button.evaluate((el) => {
          const own = el.getBoundingClientRect(), row = (el.closest("article") ?? el.closest("div"))!;
          return [...row.querySelectorAll("span")].filter((part) => !part.contains(el) && part.childElementCount === 0 && part.textContent !== "").filter((part) => {
            const box = part.getBoundingClientRect();
            return box.width > 0 && box.right > own.left && box.left < own.right && box.bottom > own.top && box.top < own.bottom;
          }).map((part) => part.textContent);
        });
        expect(under, view).toEqual([]);
      }
      await button.tap();
      const question = page.getByRole("dialog", { name: `Take ${roads.name} out of a project`, exact: true });
      await expect(question.getByRole("button", { name: "Take it out", exact: true })).toBeInViewport({ ratio: 1 });
      await question.getByRole("button", { name: "Take it out", exact: true }).tap();
      const said = page.locator("[data-project-notice]"), undo = said.getByRole("button", { name: "Undo", exact: true });
      await expect(said).toBeInViewport({ ratio: 1 });
      await expect(undo).toBeFocused();
      expect((await undo.boundingBox())!.height).toBeGreaterThanOrEqual(43.5);
      await undo.tap();
      await expect(said).toContainText(`${roads.name} is back in ${name}.`);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
    } finally {
      await closePages();
      await closeAll(people);
    }
  });
}
