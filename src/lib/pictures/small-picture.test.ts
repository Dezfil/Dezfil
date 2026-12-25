import { beforeEach, expect, it, vi } from "vitest";
import sharp from "sharp";
import { smallPicture, forgetSmallPicturesForTests, makeSmallPicture } from "./small-picture";

const png = (red: number, width = 1280, height = 800) =>
  sharp({ create: { width, height, channels: 3, background: { r: red, g: 90, b: 60 } } }).png().toBuffer();

beforeEach(() => forgetSmallPicturesForTests());

it("makes a WebP of the width asked for, whole, and answers the kept one after", async () => {
  const large = await png(10), made = (await makeSmallPicture(large, 720))!;
  expect(await sharp(made).metadata()).toMatchObject({ format: "webp", width: 720, height: 450 });
  expect(await makeSmallPicture(Buffer.from(large), 720)).toBe(made);
  expect(await makeSmallPicture(large, 1280)).not.toBe(made);
  expect(await makeSmallPicture(await png(200), 720)).not.toBe(made);
});

it("makes a size once however many ask for it at the same time, and never larger than the picture", async () => {
  const small = await png(30, 400, 250);
  const [first, second] = await Promise.all([makeSmallPicture(small, 720), makeSmallPicture(small, 720)]);
  expect(second).toBe(first);
  expect(await sharp(first!).metadata()).toMatchObject({ width: 400, height: 250 });
});

it("answers nothing for bytes that are no picture, and makes the next one", async () => {
  const said = vi.spyOn(console, "error").mockImplementation(() => {});
  expect(await makeSmallPicture(Buffer.from("not a picture"), 720)).toBeNull();
  expect(said).toHaveBeenCalledOnce();
  expect(await makeSmallPicture(await png(50), 720)).not.toBeNull();
});

it("never holds a request past its wait, and has the size for the next one", async () => {
  const large = await png(70);
  expect(await smallPicture(large, 720, 0)).toBeNull();
  const made = await makeSmallPicture(large, 720);
  expect(made).not.toBeNull();
  for (const wanted of [1, 300, 720]) expect(await smallPicture(large, wanted)).toBe(made);
  for (const wanted of [721, 4000]) expect((await sharp((await smallPicture(large, wanted))!).metadata()).width).toBe(1280);
});
