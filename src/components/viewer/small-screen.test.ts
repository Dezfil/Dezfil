import { describe, expect, it } from "vitest";
import { smallShape } from "./small-screen";

/**
 * When a published page takes the small layout, by the size of its frame:
 * narrower than 640, or lower than 480 while narrower than 960. The app's
 * own embed code is 480 high, so an embed in a wide page is not small.
 */

const at = (width: number, height: number) => smallShape({ width, height });

describe("the small screen", () => {
  it("is a phone upright, with the card at the foot", () => {
    for (const [w, h] of [[390, 844], [360, 640], [430, 932], [320, 568]]) expect(at(w, h), `${w} × ${h}`).toBe("foot");
  });

  it("is a phone on its side, with the card at the side", () => {
    for (const [w, h] of [[844, 390], [640, 360], [956, 440], [568, 320]]) expect(at(w, h), `${w} × ${h}`).toBe("side");
  });

  it("ends at 640 wide", () => {
    expect([at(639, 900), at(640, 900)]).toEqual(["foot", null]);
  });

  it("ends at 480 high, where the app's own embed code stands", () => {
    expect([at(700, 479), at(700, 480), at(1200, 480)]).toEqual(["side", null, null]);
  });

  it("ends at 960 wide on a low screen", () => {
    expect([at(959, 400), at(960, 400)]).toEqual(["side", null]);
  });

  it("is never a desktop", () => {
    for (const [w, h] of [[1280, 800], [1440, 900], [1280, 400], [1024, 768], [768, 1024]]) expect(at(w, h), `${w} × ${h}`).toBeNull();
  });

  it("puts the card at the foot of a low frame with no room beside it", () => {
    expect([at(479, 300), at(480, 300), at(400, 420), at(600, 480)]).toEqual(["foot", "side", "foot", "foot"]);
  });

  it("is not guessed where the size is not known", () => {
    expect(smallShape({ width: undefined, height: undefined })).toBeNull();
  });
});
