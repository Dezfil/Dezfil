import { test, expect, type Page } from "@playwright/test";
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
