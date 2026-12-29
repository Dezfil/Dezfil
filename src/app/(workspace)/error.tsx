"use client";

import { usePathname } from "next/navigation";
import { BrokenPage } from "@/components/BrokenPage";

/** A page of the workspace that broke while it was drawn: the bar and the
 * rail stay around the card, and going to another page clears it. */
export default function WorkspacePageBroke({ error }: { error: unknown }) {
  return <BrokenPage error={error} pathname={usePathname()} />;
}
