/** As much of a name or a sentence as anybody reads of it on a card or in a
 * line. Words within it stay as they are; longer ones end where they are cut. */
const READ = 200;
export function shortWords(text: string): string {
  if (text.length <= READ) return text;
  // By characters, so that none is cut in two.
  const points = Array.from(text.slice(0, 2 * READ + 2));
  return points.length <= READ ? text : `${points.slice(0, READ).join("")}…`;
}
