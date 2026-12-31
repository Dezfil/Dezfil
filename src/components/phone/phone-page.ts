"use client";

import { useLayoutEffect } from "react";
import { useBuilderPhone, type BuilderPhoneShape } from "../builder/phone/builder-phone";
import { useScreenKeyboard } from "./screen-keyboard";

/**
 * How a page stands on a phone. "whole" takes the screen, as the map builder
 * does: the bar and the side menu are gone, and the page has its own way back.
 * "beside" keeps both.
 */
export type PhonePage = "whole" | "beside";

/**
 * The phone's shape the page is in, by the map builder's own rule, and null
 * in a wider window or for a part that is no page of its own. While there is one, the page is marked, and the shared
 * controls take a finger's size from the mark. A page with the whole screen
 * keeps its room over the phone's keyboard.
 */
export function usePhonePage(page: PhonePage | null): BuilderPhoneShape | null {
  const window = useBuilderPhone();
  const shape = page === null ? null : window;
  const small = shape !== null;
  useLayoutEffect(() => {
    if (!small || page === null) return;
    const { body } = document;
    body.setAttribute("data-phone-page", page);
    return () => body.removeAttribute("data-phone-page");
  }, [small, page]);
  useScreenKeyboard(small && page === "whole");
  return shape;
}
