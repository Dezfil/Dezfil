import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { BuilderStageControls } from "./BuilderStageControls";
import { SaveWatch } from "../save-again";

type Props = Parameters<typeof BuilderStageControls>[0];
const draw = {
  mode: { open: false, tool: null, selected: null },
  session: { session: null, waiting: [], commit: async () => {}, deleteFeature: async () => {} },
  selectedRing: null,
  moveVertex: () => {},
} as unknown as Props["draw"];

/** The stage's furniture with a notice in its chip, as rendered. */
function stage(notice: Props["notice"]): string {
  const html = renderToStaticMarkup(
    <BuilderStageControls cameraRef={{ current: null }} bearing={0} pitch={0} onFitAll={() => {}}
      mapFull={false} onMapFull={() => {}} drawCamera={null} draw={draw} saving={false} saves={new SaveWatch()} notice={notice} />,
  );
  return html;
}
/** The notice line of the chip. */
const noticeLine = (notice: Props["notice"]) => stage(notice).match(/<span[^>]*data-save-status="notice"[^>]*>/)?.[0] ?? "";

it("draws a failed or partly failed upload's notice in the chip's failure tone, and a whole one plainly", () => {
  expect(noticeLine({ text: "roads.csv could not be imported", tone: "danger" })).toContain('data-tone="bad"');
  expect(noticeLine({ text: "Added wells to this map · roads.csv could not be imported", tone: "warn" })).toContain('data-tone="bad"');
  expect(noticeLine({ text: "Added wells to this map", tone: "ok" })).not.toContain("data-tone");
  expect(noticeLine("Updated wells · 12 ms")).not.toContain("data-tone");
});

it("gives a notice that stays a way to dismiss it, and none to one that goes by itself", () => {
  const onDismiss = () => {};
  const dismiss = /<button[^>]*>Dismiss<\/button>/;
  expect(stage({ text: "Added roads to this map. Skipped 1 member: styles (no geometry)", tone: "warn", onDismiss })).toMatch(dismiss);
  expect(stage({ text: "roads.csv could not be imported", tone: "danger", onDismiss })).toMatch(dismiss);
  expect(stage({ text: "Added roads to this map", tone: "ok", onDismiss })).not.toMatch(dismiss);
  expect(stage("Updated roads · 12 ms")).not.toMatch(dismiss);
});
