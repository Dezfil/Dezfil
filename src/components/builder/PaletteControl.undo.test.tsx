import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { CustomPalette } from "@/lib/metadata/palettes";
import type { HostElement } from "../testing/dom-host";
import { mountForm } from "../testing/field-host";
import { PaletteControl } from "./PaletteControl";

/** The palettes a person saved, in the layer panel's list: the cross deletes
 * at once, and the line under the list takes it back. */
const HEAT: CustomPalette = { name: "custom-0a1b2c3d", label: "Heat", stops: [{ color: "#000000", position: 0 }, { color: "#ffffff", position: 1 }] };
const COLD: CustomPalette = { ...HEAT, name: "custom-4e5f6a7b", label: "Cold" };

let form: ReturnType<typeof mountForm>;
let saved: CustomPalette[];
let refusing: boolean;
let sent: unknown[];
beforeEach(() => {
  form = mountForm();
  saved = [HEAT, COLD];
  refusing = false;
  sent = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit = {}) => {
    if (refusing && init.method) return Response.json({ error: { code: "storage_full", message: "The storage is full." } }, { status: 507 });
    if (init.method === "DELETE") saved = saved.filter(({ name }) => !url.endsWith(name));
    if (init.method === "POST") {
      const palette = JSON.parse(String(init.body)) as CustomPalette;
      sent.push(palette);
      saved = [...saved, palette];
      return Response.json(palette, { status: 201 });
    }
    return Response.json({ custom: saved });
  }));
});
afterEach(() => { form.unmount(); vi.unstubAllGlobals(); });

const line = (): HostElement | undefined => form.all("[data-palette-undo]")[0];
const press = async (name: string) => { await form.press(form.button(name)); await form.settle(); };
const rows = () => form.all("button").map((each) => each.getAttribute("aria-label") ?? "").filter((label) => label.startsWith("Delete palette"));
async function open() {
  await form.render(<PaletteControl kind="sequential" name="Palette" palette={HEAT.name} currentColors={[]} classes={5} reversed={false} disabled={false} onChange={() => {}} />);
  await form.press(form.one("[aria-expanded]"));
  await form.settle();
}

it("puts a deleted palette back under the name the layers carry", async () => {
  await open();
  await press("Delete palette Heat");
  expect(rows()).toEqual(["Delete palette Cold"]);
  expect(line()?.textContent).toBe("Heat deleted. Undo");
  expect(form.document.activeElement?.textContent).toBe("Undo");
  await press("Undo");
  expect(sent).toEqual([HEAT]);
  expect(rows()).toEqual(["Delete palette Cold", "Delete palette Heat"]);
  expect(line()?.textContent).toBe("Heat is back. ");
  expect(form.one("[aria-expanded]").getAttribute("aria-label")).toBe("Palette: Heat");
});

it("says why a palette could not be deleted, and offers no Undo", async () => {
  await open();
  refusing = true;
  await press("Delete palette Heat");
  expect(form.all('[role="alert"]').map((each) => each.textContent).join()).toContain("The storage is full.");
  expect(line()).toBeUndefined();
  expect(rows()).toHaveLength(2);
});
