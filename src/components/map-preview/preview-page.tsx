"use client";

import { createContext, useContext, type ReactNode } from "react";
import type { Viewport } from "@/lib/metadata/maps";

/**
 * What a published page is told by the server as it is served, for a preview
 * that opens in a page already served: the view a new map is made with, by
 * which a map nobody has framed opens framed to its data, and the page of
 * whoever runs the instance, linked beside the credit.
 */
export interface PreviewPage {
  start: Viewport | null;
  operatorPage: string | null;
}

const Page = createContext<PreviewPage>({ start: null, operatorPage: null });

export function PreviewPageProvider({ start, operatorPage, children }: PreviewPage & { children: ReactNode }) {
  return <Page.Provider value={{ start, operatorPage }}>{children}</Page.Provider>;
}

export const usePreviewPage = (): PreviewPage => useContext(Page);
