import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import path from "node:path";
import type { Database } from "better-sqlite3";
import { buildOpenApiDocument } from "@/lib/api/openapi";
import { open } from "./db";
import {
  customPaletteProblem,
  createCustomPalette,
  listCustomPalettes,
  getCustomPalette,
  deleteCustomPalette,
} from "./palettes";

let dir: string;
let db: Database;

beforeEach(async () => {
  dir = await mkdtemp(path.join(process.cwd(), ".tmp-test-"));
  db = open(path.join(dir, "metadata.sqlite"));
});

afterEach(async () => {
  db.close();
  await rm(dir, { recursive: true, force: true });
});

const STOPS = [
  { color: "#112233", position: 0 },
  { color: "#445566", position: 0.4 },
  { color: "#FFEEDD", position: 1 },
];

describe("custom palettes", () => {
  it("validates payloads with explanations", () => {
    expect(customPaletteProblem({ label: "Brand", stops: STOPS })).toBeNull();
    expect(customPaletteProblem(null)).toMatch(/object/);
    expect(customPaletteProblem({ label: "", stops: STOPS })).toMatch(/label/);
    expect(
      customPaletteProblem({ label: "x", stops: [STOPS[0]] }),
    ).toMatch(/stops/);
    expect(
      customPaletteProblem({
        label: "x",
        stops: [
          { color: "red", position: 0 },
          { color: "#000000", position: 1 },
        ],
      }),
    ).toMatch(/hex/);
    expect(
      customPaletteProblem({
        label: "x",
        stops: [
          { color: "#000000", position: 0.9 },
          { color: "#ffffff", position: 0.1 },
        ],
      }),
    ).toMatch(/decrease/);
  });

  it("creates, lists, fetches, and deletes a palette", () => {
    const saved = createCustomPalette({ label: " Brand ", stops: STOPS }, db);
    expect(saved.name).toMatch(/^custom-[0-9a-f]{8}$/);
    expect(saved.label).toBe("Brand");
    // Stored lowercase, sorted by position.
    expect(saved.stops[2].color).toBe("#ffeedd");
    expect(listCustomPalettes(db)).toHaveLength(1);
    expect(getCustomPalette(saved.name, db)?.label).toBe("Brand");
    expect(deleteCustomPalette(saved.name, db)).toBe(true);
    expect(deleteCustomPalette(saved.name, db)).toBe(false);
    expect(listCustomPalettes(db)).toHaveLength(0);
  });

  it("keeps creation order in the listing", () => {
    createCustomPalette({ label: "A", stops: STOPS }, db);
    createCustomPalette({ label: "B", stops: STOPS }, db);
    expect(listCustomPalettes(db).map((p) => p.label)).toEqual(["A", "B"]);
  });

  it("numbers a label another saved palette has, within the length a label may have", () => {
    const label = (text: string) => createCustomPalette({ label: text, stops: STOPS }, db).label;
    expect([label("My palette"), label("My palette"), label("my palette"), label("Heat 2020"), label("Heat 2020")])
      .toEqual(["My palette", "My palette 2", "my palette 3", "Heat 2020", "Heat 2020 (2)"]);
    label("x".repeat(60));
    expect(label("x".repeat(60))).toBe(`${"x".repeat(58)} 2`);
  });

  it("puts a deleted palette back under the name the layers carry, and never over one that is there", () => {
    const saved = createCustomPalette({ label: "Brand", stops: STOPS }, db);
    deleteCustomPalette(saved.name, db);
    expect(createCustomPalette(saved, db)).toEqual(saved);
    expect(getCustomPalette(saved.name, db)).toEqual(saved);
    expect(() => createCustomPalette({ ...saved, label: "Other" }, db)).toThrow(expect.objectContaining({ status: 409, message: "The palette \"Brand\" is in the list already." }));
    expect(listCustomPalettes(db)).toEqual([saved]);
  });

  it("lists the refusal of a name that is there among its answers in the API description", () => {
    const { post } = buildOpenApiDocument().paths["/api/palettes"] as { post: { responses: Record<string, { description: string }> } };
    expect(post.responses["409"].description).toContain("not deleted");
  });

  it("takes no name but one a saved palette can have", () => {
    for (const name of ["viridis", "custom-1", "", 7, null]) expect(customPaletteProblem({ label: "x", stops: STOPS, name }), String(name)).toMatch(/name/);
    expect(customPaletteProblem({ label: "x", stops: STOPS, name: "custom-0a1b2c3d" })).toBeNull();
  });
});
