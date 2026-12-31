"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";
import { contributePath, releasePath } from "./path-model";
import { PlainCrumbTail } from "./PlainCrumbTail";

/** What the header and the browser tab say of an address that holds nothing:
 * the page's own title, after the way back. */
export function NotFoundPath({ name }: { name: string }) {
  const pathname = usePathname();
  useEffect(() => {
    if (!pathname) return;
    contributePath(pathname, { name, projectId: null, missing: true });
    return () => releasePath(pathname);
  }, [pathname, name]);
  return <PlainCrumbTail name={name} />;
}
