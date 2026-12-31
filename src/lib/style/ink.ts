import type { RgbaColor } from "./style";

/** Text over a color that somebody chose: black or white, whichever stands
 * out more. One of the two always reaches 4.5 to 1. */

type Rgb = Pick<RgbaColor, "r" | "g" | "b">;

const BLACK: Rgb = { r: 0, g: 0, b: 0 }, WHITE: Rgb = { r: 255, g: 255, b: 255 };

/** The basemaps' own ground, near enough for what shines through a mark. */
const GROUND = { light: { r: 238, g: 240, b: 236 }, dark: { r: 28, g: 31, b: 33 } } as const;

function luminance({ r, g, b }: Rgb): number {
  const [red, green, blue] = [r, g, b].map((part) => {
    const share = part / 255;
    return share <= 0.04045 ? share / 12.92 : ((share + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

/** The ink for text on a mark of this color, on a map of this tone. */
export function inkOn({ r, g, b, a }: RgbaColor, tone: keyof typeof GROUND): Rgb {
  const under = GROUND[tone];
  const over = (part: number, ground: number) => part * a + ground * (1 - a);
  const light = luminance({ r: over(r, under.r), g: over(g, under.g), b: over(b, under.b) });
  return (light + 0.05) / 0.05 >= 1.05 / (light + 0.05) ? BLACK : WHITE;
}
