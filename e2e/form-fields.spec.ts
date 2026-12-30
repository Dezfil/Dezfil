// The one look of every form: the name above a field, white to type in and
// grey when held, one dropdown with a drawn caret, one ring, and what is
// wrong right under its field. One form of each kind is opened and read on
// the page; that no form paints its own is held by the source check
// (src/field-boundary.test.ts). The heights are the ones the forms had
// before they shared a look.
//
// Environment: the documented gate (isolated server, fresh data dir). Run
// with DEZFIL_BASE_URL at the server.
import { test, expect, type Browser, type Locator, type Page } from "@playwright/test";
import { CONNECTION, fieldNamed, house, lookOf, PLACES, problemOf, rings, runId, seedWorld, type World } from "./form-fields-support";
import { closeAll, createProject, invitePerson, runTag, type Person } from "./sharing-support";

test.use({ viewport: { width: 1440, height: 900 } });

let world: World;
test.beforeAll(async ({ browser }) => {
  test.setTimeout(120_000);
  const page = await (await browser.newContext()).newPage();
  await house(page);
  world = await seedWorld(page);
  await page.context().close();
});

const open = async (page: Page, place: string) => {
  await house(page);
  await PLACES[place](page, world);
};
/** Away with whatever has the pointer: a hovered field is no resting one. */
const rest = (page: Page) => page.mouse.move(1, 1);

/** A form of each kind, its fields by name, and the height each had. */
const FORMS: Record<string, Record<string, number>> = {
  "new project": { Name: 35.5 },
  "new workflow": { Name: 35.5 },
  "template copy": { "Project name": 35.5 },
  "add to a map": { "Layer name": 35.5 },
  "save as dataset": { "Name for the new dataset": 30 },
  "new connection": { "Paste a connection URL": 34, "Connection name": 34, Host: 34, Password: 34 },
  "PostGIS import": { "Table name": 30, Filter: 30, "Row limit": 30 },
  "OpenStreetMap import": { "Table names start with": 36 },
  "Overture import": { Country: 36, Release: 36, "Table name": 36 },
  "link import": { "File URL": 38, "Table name": 38 },
  "settings general": { "Instance name": 30, "Landing page": 30 },
  "settings maps": { Latitude: 30, Longitude: 30, Zoom: 30 },
  "export a project": { "File name": 32, "Dataset format": 34 },
  "widget editor": { "Group by": 32, "Rank by": 32, Title: 32 },
  "custom basemap": { "Style URL": 30, Name: 30 },
  "tool settings": { "Distance (m)": 32, "Table name": 32 },
  "workflow step": { "Distance (m)": 32, "Dataset name": 32 },
  "set geometry": { Projection: 30 },
};

for (const [place, fields] of Object.entries(FORMS)) {
  test(`${place}: names above in sentence case, white fields at the height they had`, async ({ page }) => {
    await open(page, place);
    for (const [name, height] of Object.entries(fields)) {
      const field = fieldNamed(page, name);
      await expect(field, name).toBeVisible();
      await rest(page);
      // Read again while a result behind the form is still settling.
      await expect.poll(async () => (await lookOf(field)).name, `the name ${name}`).not.toBeNull();
      const look = await lookOf(field);
      expect(look.name, `the name ${name}`).toEqual({ size: "12px", weight: "500", case: "none", ink: look.tone.ink, above: true });
      expect(look.ground, `the ground of ${name}`).toBe(look.tone.typed);
      expect(Math.abs(look.height - height), `the height of ${name}: ${look.height}`).toBeLessThanOrEqual(1);
    }
  });
}

test("the layer's name keeps its place beside its field", async ({ page }) => {
  await open(page, "add a layer");
  const look = await lookOf(fieldNamed(page.getByRole("dialog"), "Layer name"));
  expect(look.name).toEqual({ size: "12px", weight: "500", case: "none", ink: look.tone.ink, above: false });
  expect(look.height).toBe(32);
});

test("the sign-in screen: plain names over white fields, and a failure that names none of them", async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
  const page = await context.newPage();
  await page.goto("/sign-in");
  for (const name of ["Email", "Password"]) {
    const look = await lookOf(fieldNamed(page, name));
    expect(look.name, name).toEqual({ size: "12px", weight: "500", case: "none", ink: look.tone.ink, above: true });
    expect([look.ground, look.height], name).toEqual([look.tone.typed, 38]);
  }
  await fieldNamed(page, "Email").fill(`nobody-${runId}@example.test`);
  await fieldNamed(page, "Password").fill("not the password at all");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("alert").filter({ hasText: /\S/ }).first()).toBeVisible();
  await expect(page.locator('[aria-invalid="true"]')).toHaveCount(0);
  await context.close();
});

test("a field that is held is grey, and one to copy keeps its full ink", async ({ page }) => {
  await house(page);
  // Adding connections is for admins, and this person is none.
  await page.route("**/api/config", async (route) => {
    const response = await route.fetch(), body = await response.json();
    await route.fulfill({ response, json: { ...body, rules: { ...body.rules, "connections.create": "admins" } } });
  });
  await page.route("**/api/account", async (route) => {
    const response = await route.fetch(), body = await response.json();
    await route.fulfill({ response, json: { ...body, account: { ...body.account, isAdmin: false } } });
  });
  await page.goto(`/connections/${CONNECTION.id}`);
  await expect(fieldNamed(page, "Host")).toBeDisabled();
  for (const name of ["Host", "Port", "Database"]) {
    const look = await lookOf(fieldNamed(page, name));
    expect([look.ground, look.ink], name).toEqual([look.tone.held, look.tone.quiet]);
  }
  for (const name of ["Connection name", "Username", "Password"]) {
    const look = await lookOf(fieldNamed(page, name));
    expect([look.disabled, look.ground], name).toEqual([false, look.tone.typed]);
  }
  await page.unrouteAll();
  await open(page, "settings tokens");
  const token = await lookOf(fieldNamed(page, "New token"));
  expect([token.ground, token.ink]).toEqual([token.tone.held, token.tone.ink]);
});

/* ---- dropdowns ---- */

/** Where the dropdowns are, and the widths of those as wide as their words. */
const DROPDOWNS: Record<string, Record<string, number>> = {
  "maps list": { "Sort maps": 139 }, "data list": { "Sort tables": 138 }, "workflows list": { "Sort workflows": 139 },
  "projects list": { "Sort projects": 138 }, "connections list": { "Sort connections": 139 },
  "settings maps": { "Color cycle": 160 }, "settings security": { "Stay signed in for": 160, "New tokens expire after": 160 }, "settings limits": { "Longest token lifetime": 160 },
  "settings tokens": { "MCP client": 340 }, "settings general": { "Landing page": 340 },
  palette: { Steps: 49, "Fill color attribute": 208, "Fill classification method": 208 }, "label section": { "Label text": 208 }, "Overture import": { Country: 273 },
  "widget editor": { "Group by": 288 }, "export a project": { "Dataset format": 200 }, "set geometry": { "Longitude column": 132, Projection: 306 },
  "tool calculation": { "Match when": 318 }, "step calculation": { "Match when": 290 },
};

for (const [place, widths] of Object.entries(DROPDOWNS)) {
  test(`${place}: every dropdown shows one drawn caret beside its words`, async ({ page }) => {
    await open(page, place);
    await expect(fieldNamed(page, Object.keys(widths)[0])).toBeVisible();
    const drawn = await page.locator("select:visible").evaluateAll((all: HTMLSelectElement[]) => all.map((el) => {
      const box = el.getBoundingClientRect(), css = getComputedStyle(el);
      const carets = [...el.parentElement!.querySelectorAll("svg")].map((svg) => svg.getBoundingClientRect());
      const pen = document.createElement("canvas").getContext("2d")!;
      pen.font = `${css.fontWeight} ${css.fontSize} ${css.fontFamily}`;
      return {
        name: el.getAttribute("aria-label") ?? el.labels?.[0]?.textContent ?? "", arrow: css.appearance, carets: carets.length,
        inside: carets.every((c) => c.right <= box.right && c.left >= box.left && c.top >= box.top && c.bottom <= box.bottom),
        /* Where the words must end, and where the caret begins. */
        clear: carets.every((c) => c.left >= box.right - parseFloat(css.paddingRight)),
        fits: Math.max(...[...el.options].map((o) => pen.measureText(o.text).width)) <= el.clientWidth - parseFloat(css.paddingLeft) - parseFloat(css.paddingRight) + 0.5,
      };
    }));
    expect(drawn.length).toBeGreaterThan(0);
    for (const one of drawn) expect({ ...one, name: "", fits: true }, one.name).toEqual({ name: "", arrow: "none", carets: 1, inside: true, clear: true, fits: true });
    for (const [name, width] of Object.entries(widths)) {
      const look = await lookOf(fieldNamed(page, name));
      expect(Math.abs(look.width - width), `the width of ${name}: ${look.width}`).toBeLessThanOrEqual(2);
      if (name.startsWith("Sort")) expect(drawn.find((one) => one.name === name)!.fits, `${name} shows its longest choice whole`).toBe(true);
    }
  });
}

test("a palette's stops keep the height of the numbers beside them", async ({ page }) => {
  await open(page, "palette");
  await page.getByRole("button", { name: "New palette" }).click();
  const stops = page.getByLabel(/^Stop \d+ position/);
  await expect(stops.first()).toBeVisible();
  expect(new Set(await stops.evaluateAll((all) => all.map((el) => Math.round(el.getBoundingClientRect().height))))).toEqual(new Set([30]));
});

test("the search over the SQL page's tables is as wide as its pane", async ({ page }) => {
  await open(page, "sql page");
  const [field, box, pane] = await fieldNamed(page, "Search tables").evaluate((el) =>
    [el, el.parentElement!, el.parentElement!.parentElement!].map((one) => one.clientWidth));
  expect(pane - box, `a field of ${field} in a box of ${box} in ${pane}`).toBeLessThanOrEqual(26);
});

test("a list the server decides keeps the space between its lines", async ({ page }) => {
  await open(page, "settings data");
  const hosts = page.locator("textarea:disabled").first();
  await expect(hosts).toBeVisible();
  expect(await hosts.evaluate((el) => parseFloat(getComputedStyle(el).lineHeight) / parseFloat(getComputedStyle(el).fontSize))).toBeCloseTo(1.6, 2);
});

test("a dropdown is chosen from by keyboard", async ({ page }) => {
  await open(page, "maps list");
  const sort = fieldNamed(page, "Sort maps");
  await sort.focus();
  await page.keyboard.press("n");
  await expect(sort.locator("option:checked")).toHaveText(/^Name/);
});

test("a calculation, its column, its name and Remove stay in one row", async ({ page }) => {
  for (const place of ["tool calculation", "step calculation"]) {
    await open(page, place);
    const remove = page.getByRole("button", { name: "Remove value 1" });
    const [row, end, ...fields] = await Promise.all([
      remove.locator("..").boundingBox(), remove.boundingBox(),
      ...["Aggregate 1", "Column 1", "Call value 1"].map((name) => page.getByLabel(name).boundingBox()),
    ]);
    expect(end!.x + end!.width, place).toBeLessThanOrEqual(row!.x + row!.width + 0.5);
    expect([end!.height, ...fields.map((f) => f!.height)], place).toEqual([26, 31, 31, 32]);
    const widths = fields.map((f) => f!.width), before = place === "tool calculation" ? 80.1 : 70.8;
    for (const width of widths) expect(Math.abs(width - before), `${place}: ${widths.join(", ")}`).toBeLessThanOrEqual(2);
  }
});

/* ---- what is wrong ---- */

test("New project: an empty name and a refused one say so under the field, and a letter clears them", async ({ page }) => {
  await open(page, "new project");
  const name = fieldNamed(page.getByRole("dialog"), "Name"), create = page.getByRole("dialog").getByRole("button", { name: /^Create/ });
  for (const press of [() => create.click(), () => name.press("Enter")]) {
    for (const typed of ["", "n".repeat(121)]) {
      await name.fill(typed);
      await press();
      await expect(name).toHaveAttribute("aria-invalid", "true");
      await expect.poll(() => problemOf(name)).toEqual({ text: expect.stringMatching(/\w/), size: "11px", gap: 6, role: "alert", sign: true, red: true, focused: true });
      // A name at its longest takes no letter more: one goes.
      await page.keyboard.press(typed ? "Backspace" : "x");
      await expect(name).not.toHaveAttribute("aria-invalid", "true");
      await expect.poll(() => problemOf(name)).toBeNull();
    }
  }
});

test("a form in Settings takes the person back to the field that is wrong", async ({ page }) => {
  await open(page, "settings libraries");
  const card = page.locator("form").filter({ has: page.getByLabel("Style address") });
  await fieldNamed(card, "Style address").fill("https://tiles.example.org/style.json");
  await card.getByRole("button", { name: "Add style" }).click();
  const name = fieldNamed(card, "Name");
  await expect.poll(() => problemOf(name)).toEqual({ text: "Name the style.", size: "11px", gap: 6, role: "alert", sign: true, red: true, focused: true });
  await page.keyboard.type("B");
  await expect.poll(() => problemOf(name)).toBeNull();
});

test("a number in Settings left out of range says so and lets the person go on", async ({ page }) => {
  await open(page, "settings limits");
  const number = fieldNamed(page, "Query time limit");
  await number.fill("99999");
  await number.press("Tab");
  await expect(number).toHaveAttribute("aria-invalid", "true");
  await expect.poll(() => problemOf(number)).toEqual({ text: expect.stringMatching(/^Enter a number from/), size: "11px", gap: 6, role: null, sign: true, red: true, focused: false });
  expect(await page.evaluate(() => document.activeElement?.tagName)).not.toBe("BODY");
  await expect(fieldNamed(page, "Rows shown in results")).toBeFocused();
});

test("a workflow step says a taken name under it while it is typed, and never takes the focus", async ({ page }) => {
  await open(page, "workflow step");
  const name = fieldNamed(page, "Dataset name");
  await name.fill(world.table);
  await expect(name).toHaveAttribute("aria-invalid", "true");
  await expect.poll(() => problemOf(name)).toEqual({ text: expect.stringContaining("already exists"), size: "11px", gap: 6, role: null, sign: true, red: true, focused: true });
  await name.pressSequentially("_free");
  await expect(name).not.toHaveAttribute("aria-invalid", "true");
  const distance = fieldNamed(page, "Distance (m)");
  await distance.fill("-5");
  await expect.poll(() => problemOf(distance)).toEqual({ text: "A distance is more than 0 metres.", size: "11px", gap: 6, role: null, sign: true, red: true, focused: true });
});

test("what the server refuses in a workflow step is marked where it is, the pointer on it or not, and goes with the first change", async ({ page }) => {
  await open(page, "workflow step");
  let answer: (() => void) | null = null;
  await page.route("**/api/recipes/*/steps/*", async (route) => {
    if (route.request().method() !== "PATCH") return route.fallback();
    if (answer) await new Promise<void>((resolve) => { answer = resolve; });
    await route.fulfill({ status: 422, json: { error: { code: "invalid_request", message: "This cannot be used here." } } });
  });
  const distance = fieldNamed(page, "Distance (m)");
  await distance.fill("900");
  await expect(distance).toHaveAttribute("aria-invalid", "true");
  await distance.hover();
  await expect.poll(() => problemOf(distance)).toEqual({ text: "This cannot be used here.", size: "11px", gap: 6, role: null, sign: true, red: true, focused: true });
  // From here on the server takes its time: the message does not wait for it.
  answer = () => {};
  await distance.press("Backspace");
  expect(await distance.getAttribute("aria-invalid")).toBeNull();
  await expect(page.getByText("This cannot be used here.")).toHaveCount(0);
  answer();
  await page.unrouteAll({ behavior: "ignoreErrors" });

  // The input: another source, refused, its edge red under the pointer too.
  await open(page, "workflow step");
  await page.route("**/api/recipes/*/steps/*", (route) => route.request().method() === "PATCH"
    ? route.fulfill({ status: 422, json: { error: { code: "invalid_request", message: "This cannot be read here." } } }) : route.fallback());
  const picker = page.locator("[data-input-picker] button").first();
  await picker.click();
  await page.locator("[data-picker-pop]").getByRole("option", { name: "not set" }).click();
  await expect(picker).toHaveAttribute("aria-invalid", "true");
  await picker.hover();
  await expect.poll(() => problemOf(picker)).toMatchObject({ text: "This cannot be read here.", size: "11px", gap: 6, sign: true, red: true });
});

test("Settings says a wrong password, a weak one and a taken email under their fields, and starting-view numbers under each", async ({ page }) => {
  await open(page, "settings account");
  const account = page.getByRole("region", { name: "Account", exact: true });
  await page.route("**/api/account/password", (route) => route.fulfill({ status: 400, json: { error: { code: "weak_password", message: "This password is too common. Choose a different one." } } }));
  await page.route("**/api/account", (route) => route.request().method() === "PATCH"
    ? route.fulfill({ status: 409, json: { error: { code: "email_taken", message: "An account already uses this email address." } } }) : route.fallback());
  await account.locator("summary").click();
  await account.getByLabel("Current password", { exact: true }).fill("a password");
  const next = account.getByLabel("New password", { exact: true });
  await next.fill("12345678");
  await next.press("Enter");
  await expect.poll(() => problemOf(next)).toMatchObject({ text: "This password is too common. Choose a different one.", role: "alert", red: true, focused: true });
  await next.press("9");
  await expect.poll(() => problemOf(next)).toBeNull();
  const email = account.getByLabel("Email", { exact: true });
  await email.fill(`other-${runId}@example.test`);
  await account.getByLabel("Current password to change email").fill("a password");
  await account.getByRole("button", { name: "Save", exact: true }).click();
  await expect.poll(() => problemOf(email)).toEqual({ text: "An account already uses this email address.", size: "11px", gap: 6, role: "alert", sign: true, red: true, focused: true });

  await open(page, "settings maps");
  const latitude = fieldNamed(page, "Latitude");
  await latitude.fill("900");
  await latitude.press("Tab");
  await expect.poll(() => problemOf(latitude)).toMatchObject({ text: expect.stringMatching(/^Enter a number from/), size: "11px", gap: 6, red: true, focused: false });
  const widths = await Promise.all(["Latitude", "Longitude", "Zoom"].map(async (name) => (await fieldNamed(page, name).boundingBox())!.width));
  expect(new Set(widths).size, `a message does not widen its column: ${widths.join(", ")}`).toBe(1);
});

test("a connection whose test fails keeps its band above the buttons and blames no field", async ({ page }) => {
  await open(page, "new connection");
  await page.route("**/api/connections/postgis", (route) => route.request().method() === "POST"
    ? route.fulfill({ status: 400, json: { error: { code: "connection_failed", message: "The server closed the connection." } } }) : route.fallback());
  for (const [name, value] of Object.entries({ "Connection name": "Berlin", Host: "db.example.org", Database: "traffic", Username: "reader", Password: "secret" })) await fieldNamed(page, name).fill(value);
  const send = page.getByRole("button", { name: "Test & save connection" });
  await send.click();
  const band = page.getByText("The server closed the connection.");
  await expect(band).toBeVisible();
  expect((await band.boundingBox())!.y).toBeLessThan((await send.boundingBox())!.y);
  await expect(page.locator('[aria-invalid="true"]')).toHaveCount(0);
});

/* ---- one ring ---- */

const focusColor = (page: Page) => page.evaluate(() => {
  const probe = document.createElement("i");
  probe.style.color = "var(--focus)";
  document.body.append(probe);
  const color = getComputedStyle(probe).color;
  probe.remove();
  return color;
});
/** The field takes the focus as from the keyboard. */
const tabInto = async (page: Page, field: Locator) => {
  await field.focus();
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Tab");
  await expect(field).toBeFocused();
};

const BOXES: [string, string, string][] = [
  ["maps list", "Search maps", "2px"], ["data list", "Search data", "2px"], ["workflows list", "Search workflows", "2px"], ["projects list", "Search projects", "2px"],
  ["connections list", "Search connections", "2px"], ["users list", "Search users", "2px"], ["templates list", "Search templates", "2px"],
  ["settings general", "Search settings", "2px"], ["OpenStreetMap import", "Add a tag filter", "2px"], ["sql page", "Search tables", "2px"], ["filters", "Search fields", "-2px"],
];
for (const theme of ["light", "dark"] as const) {
  test(`one ring around the whole box, in the app's colour (${theme})`, async ({ page }) => {
    test.setTimeout(120_000);
    await page.addInitScript((chosen) => localStorage.setItem("dezfil-theme", chosen), theme);
    for (const [place, name, offset] of BOXES) {
      await open(page, place);
      const field = fieldNamed(page, name);
      await field.focus();
      await page.keyboard.press("ArrowRight");
      expect(await page.evaluate(() => document.documentElement.dataset.theme ?? "light")).toBe(theme);
      await expect.poll(() => rings(page), place).toEqual([{ on: "box", color: await focusColor(page), offset, width: "2px", radius: expect.stringMatching(/^[1-9]/) }]);
    }
    await open(page, "workflow step");
    await page.locator("[data-input-picker] button").first().click();
    await expect(page.locator("[data-picker-pop]").getByRole("textbox")).toBeFocused();
    await expect.poll(() => rings(page), "the input picker").toEqual([{ on: "box", color: await focusColor(page), offset: "-2px", width: "2px", radius: expect.any(String) }]);
    // The search on the map has no box: the ring is its own, and the app's.
    await open(page, "builder layers");
    await tabInto(page, page.getByLabel("Search this map and places"));
    await expect.poll(() => rings(page), "the search on the map").toEqual([{ on: "field", color: await focusColor(page), offset: "2px", width: "2px", radius: expect.stringMatching(/^[1-9]/) }]);
  });
}

test("in Share the box shows the ring for its field, not for a picked person's button", async ({ browser, request, baseURL }) => {
  test.setTimeout(120_000);
  const tag = runTag();
  let people: Person[] = [];
  try {
    people = await Promise.all(["Ada", "Eli", "Vic"].map((first) => invitePerson(browser as Browser, request, baseURL!, first, tag)));
    const id = await createProject(people[0], `Survey ${tag}`);
    const page = await people[0].context.newPage();
    await page.goto(`/projects/${id}`);
    await page.getByRole("button", { name: "Share", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: /^Share / });
    const field = dialog.getByRole("combobox", { name: "Add people by name or email" });
    for (const person of people.slice(1)) {
      await field.fill(person.name);
      await dialog.getByRole("option", { name: new RegExp(person.name) }).click();
    }
    const box = field.locator(".."), off = people.slice(1).map((person) => dialog.getByRole("button", { name: `Take ${person.name} off the list` }));
    const shown = () => box.evaluate((el) => ({ ring: getComputedStyle(el).outlineStyle !== "none", edge: getComputedStyle(el).borderTopColor }));
    await off[0].focus();
    const { resting, focused } = (await lookOf(field)).tone;
    /* Forward, over the two buttons and into the field, and back again. */
    for (const [key, target, ring] of [["Tab", off[1], false], ["Tab", field, true], ["Shift+Tab", off[1], false], ["Shift+Tab", off[0], false]] as const) {
      await page.keyboard.press(key);
      await expect(target).toBeFocused();
      await expect.poll(shown, { message: `${key}: the box` }).toEqual({ ring, edge: ring ? focused : resting });
      expect((await rings(page)).map((r) => r.on), `${key}: one ring`).toEqual([ring ? "box" : "field"]);
    }
    const look = await lookOf(field);
    expect(await box.evaluate((el) => getComputedStyle(el).backgroundColor)).toBe(look.tone.typed);
  } finally {
    await closeAll(people);
  }
});

/* ---- edges ---- */

test("with forced colours the edge, the caret, the ring and the sign stay", async ({ page }) => {
  await page.emulateMedia({ forcedColors: "active" });
  await open(page, "new project");
  const name = fieldNamed(page.getByRole("dialog"), "Name");
  await name.fill("");
  await name.press("Enter");
  await expect(name).toHaveAttribute("aria-invalid", "true");
  const seen = await page.evaluate(() => {
    const field = document.activeElement as HTMLElement;
    const ground = (el: Element) => { for (let at: Element | null = el; at; at = at.parentElement) { const c = getComputedStyle(at).backgroundColor; if (!/, 0\)$|transparent/.test(c)) return c; } return ""; };
    const caret = document.querySelector("select")!.parentElement!.querySelector("svg")!;
    const sign = document.getElementById(field.getAttribute("aria-describedby")!)!.querySelector("svg")!;
    const drawn = (el: Element) => { const c = getComputedStyle(el), box = el.getBoundingClientRect(); return box.width > 0 && c.visibility === "visible" && c.color !== ground(el); };
    const css = getComputedStyle(field);
    return { edge: css.borderTopStyle === "solid" && css.borderTopColor !== css.backgroundColor, ring: css.outlineStyle === "solid" && css.outlineColor !== ground(field), caret: drawn(caret), sign: drawn(sign) };
  });
  expect(seen).toEqual({ edge: true, ring: true, caret: true, sign: true });
});

test("on a phone a field is a finger high, its text 16 px, and the caret stays inside", async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL, viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const page = await context.newPage();
  await house(page);
  await page.goto(`/maps/${world.map}`);
  await page.getByRole("tab", { name: "Layers" }).tap();
  await page.locator(`[data-layer-select="${world.layer}"]`).tap();
  const seen = await page.locator("[data-builder-pane] :is(select, input:not([type=range], [type=checkbox], [type=color], [type=radio])):visible").evaluateAll((all: HTMLElement[]) => all.map((el) => {
    const box = el.getBoundingClientRect(), css = getComputedStyle(el), caret = el.tagName === "SELECT" ? el.parentElement!.querySelector("svg")!.getBoundingClientRect() : null;
    return { height: box.height, text: css.fontSize, inside: !caret || (caret.right <= box.right && caret.left >= box.right - parseFloat(css.paddingRight)) };
  }));
  expect(seen.length).toBeGreaterThan(1);
  for (const one of seen) expect(one).toEqual({ height: 40, text: "16px", inside: true });
  await context.close();
});
