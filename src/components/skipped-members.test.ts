import { expect, it } from "vitest";
import { attributedSkippedNotice, skippedNotice, withSkips } from "./skipped-members";
import { uploadSettleNotice } from "./upload-settle-notice";

const skip = { layer: "parcels.gpkg: styles", reason: "no geometry" };

it("joins a notice and its skipped members with one sentence end", () => {
  expect(withSkips("wells is ready.", [skip])).toBe("wells is ready. Skipped 1 member: parcels.gpkg: styles (no geometry)");
  expect(withSkips("1 table ready. · roads.csv could not be imported", [skip])).toBe(
    "1 table ready. · roads.csv could not be imported. Skipped 1 member: parcels.gpkg: styles (no geometry)",
  );
  // Nothing else to say: the skipped members alone, with no stray stop.
  expect(withSkips("", [skip])).toBe("Skipped 1 member: parcels.gpkg: styles (no geometry)");
  expect(withSkips("wells is ready.", null)).toBe("wells is ready.");
});

it("says a lone file's table with its skipped members as one sentence each", () => {
  const { text } = uploadSettleNotice({
    files: 1, imported: 1, failed: 0, unconfirmed: 0, notStarted: 0, dismissed: false, batch: 1,
    entries: [{ id: 1, name: "parcels.gpkg", state: "imported", progress: 1, error: null }],
    tables: [{ name: "parcels" } as Parameters<typeof uploadSettleNotice>[0]["tables"][number]],
    skips: [{ source: "parcels.gpkg", layer: "styles", reason: "no geometry" }],
  });
  expect(text).toBe("parcels is ready. Skipped 1 member: parcels.gpkg: styles (no geometry)");
});

it("names a file once that lacks something itself", () => {
  const reason = "12 of 300 rows have no geometry";
  expect(attributedSkippedNotice([{ source: "trees.csv", layer: "trees.csv", reason, imported: true }, { source: "t.json", layer: "land", reason: "not the first" }])).toBe(`Skipped 1 member: t.json: land (not the first). Imported with something missing: trees.csv (${reason})`);
});

it("does not call a member skipped whose table was made", () => {
  const part = { layer: "roads.dbf", reason: "it has 10 rows for 3,000 shapes: 2,990 shapes came without attributes", imported: true };
  const said = "Imported with something missing: roads.dbf (it has 10 rows for 3,000 shapes: 2,990 shapes came without attributes)";
  expect(skippedNotice([part])).toBe(said);
  expect(withSkips("roads is ready.", [part])).toBe(`roads is ready. ${said}`);
  // One that was left out beside it keeps its own sentence and its own count.
  expect(skippedNotice([part, skip])).toBe(`Skipped 1 member: parcels.gpkg: styles (no geometry). ${said}`);
  expect(attributedSkippedNotice([{ ...part, source: "town.zip" }])).toBe(said.replace("roads.dbf", "town.zip: roads.dbf"));
  const { text } = uploadSettleNotice({
    files: 1, imported: 1, failed: 0, unconfirmed: 0, notStarted: 0, dismissed: false, batch: 1,
    entries: [{ id: 1, name: "town.zip", state: "imported", progress: 1, error: null }],
    tables: [{ name: "roads" } as Parameters<typeof uploadSettleNotice>[0]["tables"][number]],
    skips: [{ source: "town.zip", ...part }],
  });
  expect(text).toBe(`roads is ready. ${said.replace("roads.dbf", "town.zip: roads.dbf")}`);
});
