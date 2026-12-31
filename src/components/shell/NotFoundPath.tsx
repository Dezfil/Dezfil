"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";
import { contributePath, releasePath, usePathObject } from "./path-model";
import { PlainCrumbTail } from "./PlainCrumbTail";

/** What the header and the browser tab say of an address that holds nothing:
 * the page's own title, after the way back. It waits for the path to have it:
 * by then the header stands, which can come in the same moment as the page. */
export function NotFoundPath({ name }: { name: string }) {
  const pathname = usePathname();
  useEffect(() => {
    if (!pathname) return;
    contributePath(pathname, { name, projectId: null, missing: true });
    return () => releasePath(pathname);
  }, [pathname, name]);
  return usePathObject(pathname ?? "")?.missing ? <PlainCrumbTail name={name} /> : null;
}
