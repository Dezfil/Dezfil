"use client";

import { useState } from "react";
import { Button } from "../ui/Button";
import { PublishedNotice } from "./PublishedNotice";

/** A published map that broke while it was drawn, in the published chrome and
 * the theme the reader had. Who reads it is told nothing of the workspace, and
 * nothing technical. */
export function PublishedBroken() {
  const [theme] = useState(themeNow);
  return (
    <div data-published-view data-view-theme={theme} role="alert">
      <PublishedNotice title="This map stopped working" line="Reload to try again.">
        <Button size="chrome" onClick={() => window.location.reload()}>Reload</Button>
      </PublishedNotice>
    </div>
  );
}

/** The broken page still stands while the card is first drawn. */
const themeNow = () =>
  (typeof document !== "undefined" && document.querySelector("[data-published-view]")?.getAttribute("data-view-theme")) || "dark";
