"use client";

import { useLayoutEffect, useState, useSyncExternalStore } from "react";
import { BrokenPage } from "@/components/BrokenPage";
import { isPublished } from "@/components/broken-page";
import { rootDress } from "@/components/root-dress";
import { PublishedBroken } from "@/components/viewer/PublishedBroken";
import { DezfilDocument } from "./document";

const never = () => () => undefined;

/**
 * Where even the frame around the pages broke. This takes the place of the
 * whole document, so it brings the document's own fonts and colors, and puts
 * back the theme and the look the page had. The router is gone with the frame:
 * the address is the browser's.
 */
export default function FrameBroke({ error }: { error: unknown }) {
  const pathname = useSyncExternalStore(never, () => window.location.pathname, () => null);
  const [dress] = useState(rootDress);
  useLayoutEffect(() => {
    for (const [name, value] of dress) document.documentElement.setAttribute(name, value);
  }, [dress]);
  return (
    <DezfilDocument themeBoot={false}>
      <title>Dezfil</title>
      {isPublished(pathname) ? <PublishedBroken /> : <BrokenPage error={error} pathname={pathname} frame />}
    </DezfilDocument>
  );
}
