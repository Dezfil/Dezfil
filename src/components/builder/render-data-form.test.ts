import { expect, it, vi } from "vitest";
import { encodeDrawing } from "@/lib/drawing-wire/encode";
import { DRAWING_TYPE } from "@/lib/drawing-wire/format";
import { fetchLayerRender } from "./render-data";

/** A layer's answer is read in the form that the server sends, and is the
 * same answer in either. */
const answer = {
  ok: true, mode: "inline" as const, featureCount: 2, geometryType: "POINT" as const,
  geojson: { type: "FeatureCollection", features: [[2.35, 48.85, "Paris"], [51.39, 35.69, "Tehran"]].map(([lng, lat, name]) =>
    ({ type: "Feature", geometry: { type: "Point", coordinates: [lng, lat] }, properties: { name } })) },
};
const sends = (body: BodyInit, type: string) => vi.fn<typeof fetch>(async () => new Response(body, { headers: { "content-type": type } }));

it("asks for the compact form beside JSON, and reads whichever comes", async () => {
  const compact = sends(new Uint8Array(encodeDrawing(answer)!), DRAWING_TYPE), json = sends(JSON.stringify({ layerId: "cities", ...answer }), "application/json");
  const read = [await fetchLayerRender("cities", compact), await fetchLayerRender("cities", json)];
  expect(read).toEqual([{ layerId: "cities", ...answer }, { layerId: "cities", ...answer }]);
  expect(new Headers(compact.mock.calls[0][1]?.headers).get("accept")).toBe(`${DRAWING_TYPE}, application/json`);
});

it("says that a layer could not be read where a drawing breaks off", async () => {
  const cut = new Uint8Array(encodeDrawing(answer)!).slice(0, -4);
  expect(await fetchLayerRender("cities", sends(cut, DRAWING_TYPE))).toMatchObject({ layerId: "cities", ok: false });
});
