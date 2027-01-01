import { headOf } from "./file-reader";

/** The element that a web page begins with, which no file of data does. An
 * old or incomplete page may leave out its first ones. */
const PAGE = /^<(?:!doctype\s+html|html|head|title|meta|body|script|style)[\s>/]/i;
const BLANK = /^(?:\xEF\xBB\xBF)?\s*/, DECLARATION = /^<\?xml[^>]*>\s*/i, REMARK = "<!--";
const FIRST_BYTES = 16 * 1024;

/** Whether a text begins as a web page does, behind any blanks and remarks,
 * of which "<!-->" is the shortest.
 * One remark at a time: a pattern for all of them would try every way to
 * divide a long row. */
export function beginsAsPage(text: string): boolean {
  for (let rest = text.replace(BLANK, "").replace(DECLARATION, ""); ; rest = rest.slice(rest.indexOf("-->", 2) + 3).replace(BLANK, "")) {
    if (!rest.startsWith(REMARK)) return PAGE.test(rest);
    if (!rest.includes("-->", 2)) return false;
  }
}

/** Whether a file is a web page under the name of another file. A link that
 * asks for a sign-in or has expired often answers with one, and says that all
 * went well. What the server calls it does not count: many send a table as a
 * page. */
export async function isWebPage(file: string): Promise<boolean> {
  return beginsAsPage(await headOf(file, FIRST_BYTES));
}
