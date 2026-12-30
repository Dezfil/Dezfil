import { describe, expect, it } from "vitest";
import { smallShape, viewerShape, type SmallShape } from "./small-screen";

/**
 * When a page takes the small layout, by the size of its frame: narrower than
 * 640, or lower than 480 while narrower than 960. A published page that is
 * marked as an embed takes it under 900 as well.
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

  it("ends at 480 high", () => {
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

/** Every width at a limit, each at three heights, and squares. */
const FORMS: [width: number, height: number, byLink: SmallShape | null, embed: SmallShape | null][] = [
  [639, 400, "side", "side"], [639, 480, "foot", "foot"], [639, 800, "foot", "foot"],
  [640, 400, "side", "side"], [640, 480, null, "side"], [640, 800, null, "foot"],
  [899, 400, "side", "side"], [899, 480, null, "side"], [899, 800, null, "side"],
  [900, 400, "side", "side"], [900, 480, null, null], [900, 800, null, null],
  [959, 400, "side", "side"], [959, 480, null, null], [959, 800, null, null],
  [960, 400, null, null], [960, 480, null, null], [960, 800, null, null],
  // As high as it is wide, a pixel either way, and the frame of a tall column.
  [700, 700, null, "foot"], [700, 699, null, "side"], [700, 701, null, "foot"], [700, 900, null, "foot"],
  // The app's own embed code in a column of 700, and the smallest frames.
  [700, 480, null, "side"], [400, 300, "foot", "foot"], [500, 300, "side", "side"],
];

describe("the published page", () => {
  it.each(FORMS)("at %i × %i is %s by its link, and %s as an embed", (width, height, byLink, embed) => {
    expect([viewerShape({ width, height }, false), viewerShape({ width, height }, true)]).toEqual([byLink, embed]);
  });

  it("differs from the shared rule only in an embed from 640 to 899 wide", () => {
    for (let width = 320; width <= 1300; width += 1) for (const height of [240, 479, 480, 640, 899, 900, 1200]) {
      const shared = at(width, height);
      expect(viewerShape({ width, height }, false), `${width} × ${height}`).toBe(shared);
      const embed = viewerShape({ width, height }, true);
      if (shared || width < 640 || width >= 900) expect(embed, `${width} × ${height}`).toBe(shared);
      else expect(embed, `${width} × ${height}`).toBe(width > height ? "side" : "foot");
    }
  });

  it("is not guessed where the size of an embed is not known", () => {
    expect(viewerShape({ width: undefined, height: undefined }, true)).toBeNull();
  });
});
