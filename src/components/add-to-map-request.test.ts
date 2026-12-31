import { describe, expect, it } from "vitest";
import { landingRequest, tableSubject } from "./AddToMapDialog";
import { previewRequest } from "./builder/add-layer/catalog-state";

/**
 * The requests behind "Add to a map" and the add-layer workbench's preview.
 * A dataset is named as its reader types it, so another person's
 * same-named dataset is never the one that lands, and every landing says it
 * was written as the console reads it, which is what lets the server carry
 * it into the picked map's home. The workbench previews in the map's home,
 * the context its saved layer is read in.
 */
describe("the add-to-map landing", () => {
  it("names another person's dataset by its qualified name and gives the layer the readable name", () => {
    expect(tableSubject("ada.roads")).toEqual({ sql: "SELECT * FROM ada.roads", name: "Roads", label: "roads" });
    expect(tableSubject("roads")).toEqual({ sql: "SELECT * FROM roads", name: "Roads", label: "roads" });
    // The dialog's sentences speak of the dataset, the field of the layer.
    expect(tableSubject("ada.collision_hotspots")).toEqual({
      sql: "SELECT * FROM ada.collision_hotspots", name: "Collision hotspots", label: "collision_hotspots",
    });
    expect(tableSubject(null)).toBeNull();
  });

  it("quotes a part of the reference the engine would read as a keyword", () => {
    expect(tableSubject("order.roads")).toEqual({ sql: 'SELECT * FROM "order".roads', name: "Roads", label: "roads" });
    expect(tableSubject("semi.group")).toEqual({ sql: 'SELECT * FROM "semi"."group"', name: "Group", label: "group" });
  });

  it("says the SQL was written in the console", () => {
    expect(landingRequest(tableSubject("ada.roads")!, "  ")).toEqual({
      name: "Roads", sql: "SELECT * FROM ada.roads", writtenIn: { kind: "console" }, distinctName: true,
    });
    expect(landingRequest({ sql: "SELECT 1", name: "q", label: "q" }, "Mine").name).toBe("Mine");
  });

  it("lets the map number the name the dialog filled in, and keeps a typed one", () => {
    const roads = tableSubject("roads")!;
    expect(landingRequest(roads, "Roads").distinctName).toBe(true);
    expect(landingRequest(roads, "Roads of the harbour").distinctName).toBe(false);
  });
});

describe("the workbench preview", () => {
  it("runs in the map's home when it knows the map, else in the console", () => {
    expect(previewRequest("SELECT * FROM roads", "map-1")).toEqual({ sql: "SELECT * FROM roads", writtenIn: { kind: "map", id: "map-1" } });
    expect(previewRequest("SELECT * FROM roads")).toEqual({ sql: "SELECT * FROM roads" });
  });
});
