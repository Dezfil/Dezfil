import { expect, it } from "vitest";
import { cssRules } from "../testing/css-rules";

/** Why a question on the canvas can no longer be answered stands under its
 * text, with the same room at the sides, and not at the window's edge. */
const sides = (selector: string) => {
  const body = cssRules("src/components/workflow-canvas/WorkflowCanvas.module.css").find((rule) => rule.selector === selector)?.body;
  const [, right, , left = right] = /(?:^|;)\s*padding:\s*([^;]+)/.exec(body ?? "")?.[1].trim().split(/\s+/) ?? [];
  return [left, right];
};

it("lines the reason up with the text of the question and with its buttons", () => {
  expect(sides(".confirm > .problem")).toEqual(["18px", "18px"]);
  for (const part of [".confirmHead", ".confirmFoot"]) expect(sides(part), part).toEqual(["18px", "18px"]);
});
