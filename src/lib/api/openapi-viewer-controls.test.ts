import { expect, it } from "vitest";
import { ALL_VIEWER_CONTROLS } from "@/lib/metadata/maps";
import { buildOpenApiDocument } from "./openapi";

/**
 * What a call may state of a page's optional controls, and what an answer
 * says of them, are described apart: the light and dark control is gone from
 * pages and answers, while programs that still state it are not refused.
 */
const document = JSON.parse(JSON.stringify(buildOpenApiDocument()));
const { ViewerControls, ViewerControlsInput, PublicationState, PublishedView } = document.components.schemas;
const ref = (name: string) => `#/components/schemas/${name}`;

it("names in answers the controls a published page has", () => {
  expect(Object.keys(ViewerControls.properties).sort()).toEqual(Object.keys(ALL_VIEWER_CONTROLS).sort());
  for (const answer of [PublicationState, PublishedView]) expect(answer.properties.viewerControls.$ref).toBe(ref("ViewerControls"));
});

it("takes the same controls from a call, and the retired one, of which it says that it does nothing", () => {
  const { theme, ...rest } = ViewerControlsInput.properties;
  expect(rest).toEqual(ViewerControls.properties);
  expect(theme).toMatchObject({ type: "boolean", deprecated: true, description: expect.stringMatching(/^Accepted and ignored/) });
  expect(document.paths["/api/maps/{id}/publish"].post.requestBody.content["application/json"].schema.properties.viewerControls.$ref).toBe(ref("ViewerControlsInput"));
  const asked = document.paths["/api/maps/{id}/preview"].get.parameters.find((parameter: { name: string }) => parameter.name === "viewerControls");
  expect(asked.schema.$ref).toBe(ref("ViewerControlsInput"));
});
