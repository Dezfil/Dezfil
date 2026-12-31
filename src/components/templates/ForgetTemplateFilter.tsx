"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";
import { forgetFilter } from "./list-memory";

/**
 * The filter of the templates' list is kept for the way back from a template
 * (list-memory.ts). Any other page ends that way, and only the frame around
 * all of them sees one opened. Draws nothing.
 */
export function ForgetTemplateFilter() {
  const path = usePathname();
  useEffect(() => {
    if (path !== "/templates" && !path.startsWith("/templates/")) forgetFilter();
  }, [path]);
  return null;
}
