import { renderToStaticMarkup } from "react-dom/server";
import { useEffect, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ErrorBoundary } from "next/dist/client/components/error-boundary";
import { PathnameContext } from "next/dist/shared/lib/hooks-client-context.shared-runtime";
import { mountForm } from "@/components/testing/field-host";
import { noteUnsaved, useUnsavedNote } from "@/components/unsaved-note";
import { SaveWatch } from "@/components/save-again";
import { useSaveLine } from "@/components/use-save-line";
import { useUnsavedNavigation } from "@/components/use-unsaved-navigation";
import WorkspacePageBroke from "./(workspace)/error";
import FrameBroke from "./global-error";
import PublishedPageBroke from "./v/error";

/**
 * A page that breaks while it is drawn, under the framework's own boundary:
 * the card in its place, what the card says of unsaved work, and how it goes.
 */

vi.mock("next/link", () => ({ default: ({ href, className, children }: { href: string; className?: string; children: ReactNode }) => <a href={href} className={className} data-routed>{children}</a> }));
vi.mock("next/font/google", () => {
  const face = () => ({ variable: "font", className: "font", style: {} });
  return { Archivo: face, DM_Mono: face, Gabarito: face, IBM_Plex_Mono: face, Inter: face };
});

const boom = Object.assign(new Error("Cannot read the legend"), { digest: "77", stack: "Error: Cannot read the legend\n    at Legend (/srv/app/legend.js:1:2)" });
const Breaks = ({ now }: { now: boolean }) => {
  if (now) throw boom;
  return <p>The page</p>;
};

let form: ReturnType<typeof mountForm>;
beforeEach(() => {
  form = mountForm();
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => {
  form.unmount();
  vi.restoreAllMocks();
});

const at = (pathname: string, page: ReactNode) =>
  form.render(
    <PathnameContext.Provider value={pathname}>
      <nav>The rail</nav>
      <ErrorBoundary errorComponent={WorkspacePageBroke}>{page}</ErrorBoundary>
    </PathnameContext.Provider>,
  );
const alert = () => form.all('[role="alert"]').map((a) => a.textContent);
const links = () => form.all("a").map((a) => [a.textContent, a.getAttribute("href")]);

describe("a page of the workspace that breaks", () => {
  it("leaves the rail, says what stopped, and folds the message and the number", async () => {
    await at("/maps/m1", <Breaks now />);
    expect(form.one("nav").textContent).toBe("The rail");
    expect(alert()).toEqual(["This map stopped workingEverything that was saved is still there. Reload to go on."]);
    expect(links()).toEqual([["Go to Maps", "/maps"]]);
    const detail = form.one("details");
    expect(detail.hasAttribute("open")).toBe(false);
    expect(detail.textContent).toBe("Technical detailCannot read the legend\nDigest 77");
    expect(form.main.textContent).not.toContain("legend.js");
  });

  it("reloads on the button", async () => {
    const reload = vi.fn();
    Object.assign(window, { location: { reload } });
    await at("/maps/m1", <Breaks now />);
    await form.press(form.button("Reload"));
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("is gone once the person is on another page", async () => {
    await at("/maps/m1", <Breaks now />);
    await at("/data", <Breaks now={false} />);
    expect(form.main.textContent).toBe("The railThe page");
  });
});

/** Pages that hold a change, each in the way the app's own do. */
function AsksBeforeLeaving({ unsaved, now }: { unsaved: boolean; now: boolean }) {
  useUnsavedNavigation(unsaved);
  return <Breaks now={now} />;
}
function Saves({ saves, now }: { saves: SaveWatch; now: boolean }) {
  useSaveLine(saves);
  return <Breaks now={now} />;
}
function EditorOpen({ open, now }: { open: boolean; now: boolean }) {
  useUnsavedNote(open);
  return <Breaks now={now} />;
}
function HoldsText({ holds, now }: { holds: () => boolean; now: boolean }) {
  useEffect(() => noteUnsaved(holds), [holds]);
  return <Breaks now={now} />;
}

describe("what the card says of the work", () => {
  const SAFE = "Everything that was saved is still there. Reload to go on.";
  const UNSAVED = "Your last change may not be saved. Reload to go on.";
  const says = () => alert()[0]?.replace(/^.* stopped working/, "");

  it.each([[true, UNSAVED], [false, SAFE]])("of a page that would ask before one leaves it: %s", async (unsaved, text) => {
    await at("/maps/m1", <AsksBeforeLeaving unsaved={unsaved} now={false} />);
    await at("/maps/m1", <AsksBeforeLeaving unsaved={unsaved} now />);
    expect(says()).toBe(text);
  });

  it("of a save that is on its way, from its first moment, and of one that arrived", async () => {
    const saves = new SaveWatch();
    await at("/maps/m1", <Saves saves={saves} now={false} />);
    const save = saves.begin();
    await at("/maps/m1", <Saves saves={saves} now />);
    expect(says()).toBe(UNSAVED);

    save.end(true);
    await at("/maps/m2", <Saves saves={saves} now={false} />);
    await at("/maps/m2", <Saves saves={saves} now />);
    expect(says()).toBe(SAFE);
  });

  it("of typed text that is not saved", async () => {
    const holds = vi.fn(() => true);
    await at("/settings/general", <HoldsText holds={holds} now={false} />);
    await at("/settings/general", <HoldsText holds={holds} now />);
    expect(says()).toBe(UNSAVED);
  });

  it.each([[true, UNSAVED], [false, SAFE]])("of an editor whose text waits for Save: %s", async (open, text) => {
    await at("/maps/m1", <EditorOpen open now={false} />);
    await at("/maps/m1", <EditorOpen open={open} now={false} />);
    await at("/maps/m1", <EditorOpen open={open} now />);
    expect(says()).toBe(text);
  });

  it("forgets a change with the page that held it", async () => {
    await at("/maps/m1", <AsksBeforeLeaving unsaved now={false} />);
    await at("/data", <Breaks now={false} />);
    await at("/data", <Breaks now />);
    expect(says()).toBe(SAFE);
  });
});

describe("a published map that breaks", () => {
  const broke = (theme: string | null) =>
    form.render(
      <PathnameContext.Provider value="/v/tok">
        <ErrorBoundary errorComponent={PublishedPageBroke}>
          {theme === null ? <Breaks now /> : <div data-published-view data-view-theme={theme}><Breaks now={false} /></div>}
        </ErrorBoundary>
      </PathnameContext.Provider>,
    );

  it("says so in the published chrome, with nothing technical", async () => {
    await broke(null);
    expect(form.main.textContent).toBe("This map stopped workingReload to try again.Reload");
    expect([...form.all("details"), ...form.all("a")]).toEqual([]);
    expect(form.one("[data-published-view]").getAttribute("data-view-theme")).toBe("dark");
  });

  it("keeps the theme the reader had", async () => {
    await broke("light");
    await broke(null);
    expect(form.one("[data-published-view]").getAttribute("data-view-theme")).toBe("light");
  });
});

describe("where the frame breaks too", () => {
  it("brings a document of its own, with the same card on it", () => {
    const markup = renderToStaticMarkup(<FrameBroke error={boom} />);
    expect(markup).toMatch(/^<html lang="en" class="[^"]*font/);
    expect(markup).toContain("<title>Dezfil</title>");
    expect(markup).toMatch(/<h1[^>]*>This page stopped working<\/h1>/);
    // The router is gone: the link loads the page it opens.
    expect(markup).toMatch(/<a [^>]*href="\/"[^>]*>Go to Home<\/a>/);
    expect(markup).not.toContain("data-routed");
    expect(markup).not.toContain("legend.js");
  });
});
