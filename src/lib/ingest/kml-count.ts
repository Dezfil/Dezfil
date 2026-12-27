/** What a KML holds that its reader may leave out without a word. */
export interface KmlCount { placemarks: number; unread: string[] }

const MARK = /<!--|<!\[CDATA\[|<(?:[\w.-]+:)?(?:(Placemark)|(ExtendedData|TimeStamp|TimeSpan))(?=[\s/>])/g;
/** Longer than any of those marks, so that one over the end of a piece waits
 * for the next piece. */
const ROOM = 64;

/** Counts them while the file goes by, a piece at a time. Whatever stands in a
 * comment or a text is none. A file that does not write its letters as single
 * bytes has no marks to this look. */
export function kmlCounter(): { see: (piece: Buffer) => void; found: () => KmlCount } {
  const count: KmlCount = { placemarks: 0, unread: [] };
  let rest = "", inside: string | null = null;
  const look = (text: string, last: boolean) => {
    const end = last ? text.length : text.length - ROOM;
    let at = 0;
    while (at < end) {
      if (inside !== null) {
        const over = text.indexOf(inside, at);
        if (over < 0 || over >= end) { at = Math.max(at, end); break; }
        at = over + inside.length;
        inside = null;
        continue;
      }
      MARK.lastIndex = at;
      const mark = MARK.exec(text);
      if (!mark || mark.index >= end) { at = end; break; }
      at = mark.index + mark[0].length;
      if (mark[1]) count.placemarks++;
      else if (mark[2]) { if (!count.unread.includes(mark[2])) count.unread.push(mark[2]); }
      else inside = mark[0] === "<!--" ? "-->" : "]]>";
    }
    rest = text.slice(Math.max(at, 0));
  };
  return {
    see: (piece) => look(rest + piece.toString("latin1"), false),
    found: () => { look(rest, true); return count; },
  };
}
