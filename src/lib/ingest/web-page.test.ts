import { expect, it } from "vitest";
import { beginsAsPage } from "./web-page";

it.each([
  "<!DOCTYPE html><html></html>", "<!doctype  HTML>", "\n\n <html lang='de'>", "<head><title>a</title>", "<script>x</script>", "<body/>",
  "\xEF\xBB\xBF<html>", '<?xml version="1.0"?>\n<!DOCTYPE html>', "<!-- a --><!-- b -->\n<!----><html>", "<!--><html>", "<!---><html>",
])("%j begins as a web page", (text) => expect(beginsAsPage(text)).toBe(true));

it.each([
  "", "name,lat,lon\n", "html,head\n1,2\n", "<htmlx>", "<b>bold</b>,2\n", '<?xml version="1.0"?><kml>', "<!-- html --><kml>", "<!-- never closed <html>",
  "a<html>", "<!doctype svg>", "<tr>,1", "{\"a\":\"<html>\"}",
])("%j does not", (text) => expect(beginsAsPage(text)).toBe(false));

it("is done with any number of remarks and blanks at once", () => {
  const started = performance.now();
  for (const text of ["<!-- -->".repeat(2_000), "<!--a--> \n".repeat(1_500) + "a,b", "<!--".repeat(4_000), " ".repeat(16_000) + "a", "<?xml " + "<".repeat(16_000)])
    expect(beginsAsPage(text)).toBe(false);
  expect(beginsAsPage("<!-- -->".repeat(2_000) + "<html>")).toBe(true);
  expect(performance.now() - started).toBeLessThan(200);
});
