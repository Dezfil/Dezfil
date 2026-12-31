import { layerFailureCopy, layerUnavailable, missingTable } from "./layer-failure";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ERROR_CATALOGUE } from "@/lib/api/error-catalogue";
import { memberWord, type RunMember } from "../workflow-canvas/run-overlay";
import { PanelFailureNotes } from "./style-panel/PanelFailureNotes";

/**
 * A layer whose SQL names a dataset the reader cannot reach fails with the
 * resource diagnostic: the name as written, "not available to you". The
 * shipped failure note leads with that sentence, since it is the product's
 * own and says what to fix, instead of the catalogue's generic line with
 * the diagnostic one click deeper. Any other failure keeps its shape. A
 * workflow step already wears the API's words.
 */

const unavailable = { code: "sql_error", message: 'The dataset "ada.roads" is not available to you.' };
const engine = { code: "sql_error", message: "Binder Error: Referenced column \"x\" not found in FROM clause!" };
const html = (error: { code: string; message: string }) =>
  renderToStaticMarkup(<PanelFailureNotes renderError={error} channelError={null} onDismissChannelError={() => {}} />);

describe("the missing-dataset failure note", () => {
  it("says calmly what the layer reads and what can still be done, naming the dataset as written", () => {
    const note = html(unavailable);
    expect(note).toContain("You don’t see this layer");
    expect(note).toContain("It reads ada.roads, which is not available to you. You can still change its colors and sizes.");
    expect(note).not.toContain(ERROR_CATALOGUE.sql_error);
    expect(note).not.toContain("Technical detail");
    expect(note).not.toContain("data-render-error");
  });

  it("tells a layer that is not this person's to see from one that is broken", () => {
    expect([unavailable, engine, null].map((error) => layerUnavailable({ ok: false, error }))).toEqual([true, false, false]);
    expect([layerUnavailable({ ok: true }), layerUnavailable(undefined)]).toEqual([false, false]);
  });

  it("names the table that is gone and what to do about it, in the panel and in the layer's row", () => {
    const gone = { code: "table_missing", message: 'The table "trips" does not exist.' };
    const note = html(gone);
    expect(note).toContain("The table “trips” is gone. Import it again under this name, or change the layer’s query.");
    expect(note).toContain("data-render-error");
    expect(note).not.toContain(ERROR_CATALOGUE.sql_error);
    expect(note).not.toContain("Technical detail");
    expect(missingTable(gone)).toBe("trips");
    expect(layerFailureCopy(gone, "reader")).toEqual({ message: "The table “trips” is gone.", detail: null });
    expect(layerUnavailable({ ok: false, error: gone }), "this person's to see, and broken").toBe(false);
    expect([missingTable(engine), missingTable(unavailable), missingTable(null)]).toEqual([null, null, null]);
  });

  it("leads with what the layer still needs, where its own setup is the reason", () => {
    const ends = { code: "invalid_request", message: "Choose the origin and destination fields for this visualization." };
    const note = html(ends);
    expect(note).toContain(ends.message);
    expect(note).not.toContain("Technical detail");
    expect(note).not.toContain(ERROR_CATALOGUE.invalid_request);
    expect(layerFailureCopy(ends, "reader")).toEqual({ message: "This layer cannot be drawn as it is set up.", detail: null });
  });

  it("shows what helps a layer that lacks room on the server, and offers another try", () => {
    const small = { code: "tile_build_too_large", message: "Preparing this layer takes more than 1 MB of disk space. Show fewer rows or columns. Or ask an admin to change the limit." };
    const note = renderToStaticMarkup(<PanelFailureNotes renderError={small} onRetry={async () => {}} channelError={null} onDismissChannelError={() => {}} />);
    expect(note).toContain(small.message);
    expect(note).toContain("Try again");
    expect(note).not.toContain("Technical detail");
    // Another try changes nothing for a layer whose query is wrong.
    expect(renderToStaticMarkup(<PanelFailureNotes renderError={engine} onRetry={async () => {}} channelError={null} onDismissChannelError={() => {}} />)).not.toContain("Try again");
    // A reader can change neither the layer nor the limit.
    expect(layerFailureCopy(small, "reader")).toEqual({ message: ERROR_CATALOGUE.tile_build_too_large, detail: null });
  });

  it("says what is wrong with the query, and keeps the engine's words behind the disclosure", () => {
    const [sight, behind] = html(engine).split("<details");
    expect(sight).toContain("There is no column called “x” in what this query reads.");
    expect(sight).not.toContain("Binder Error");
    expect(behind).toContain("Technical detail");
    expect(behind).toContain("Binder Error");
    // A reader of the published map can do nothing about the query.
    expect(layerFailureCopy(engine, "reader")).toEqual({ message: "This layer cannot be drawn as it is set up.", detail: null });
  });

  it("does not take a look-alike for the diagnostic", () => {
    const note = html({ code: "sql_error", message: 'The dataset "roads" is not available to you. Also: Binder Error' });
    expect(note).not.toContain("You don’t see this layer");
    expect(note).toContain("data-render-error");
  });

  it("gives a failed workflow step the same sentence, in the API's words", () => {
    const member: RunMember = {
      stepId: "s1", ordinal: 0, operation: "buffer", name: "near", state: "failed", jobId: "j", stoppedBy: null,
      stoppedReason: null, output: null,
      attempt: { state: "failed", error: unavailable, acceptedAt: "t", startedAt: "t", finishedAt: "t", output: null },
    };
    expect(memberWord(member).reason).toBe(unavailable.message);
  });
});
