"use client";
import { useEffect } from "react";
import { ACCOUNT_CHANGED_EVENT } from "./auth/private-state";
import { letTraversalGo, takeTraversals, traversalCovered } from "./auth/kept-traversals";
import { noteUnsaved } from "./unsaved-note";

/** Native navigation owns the browser's unsaved-work warning, including Back:
 * the page takes Back and Forward itself, so the private workspace stops
 * the step before the router hears it and hands it here, and the person
 * may still stay. Account retirement bypasses it: private workspace state
 * is already gone. */
export function useUnsavedNavigation(unsaved: boolean) {
  useEffect(() => {
    if (!unsaved) return;
    let retired = false;
    const unload = (event: BeforeUnloadEvent) => {
      if (retired) return;
      event.preventDefault(); event.returnValue = "";
    };
    const account = () => { retired = true; };
    const click = (event: MouseEvent) => {
      if (retired || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const link = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>("a[href]") : null;
      if (!link || link.target === "_blank" || link.hasAttribute("download") || link.href === location.href) return;
      event.preventDefault(); event.stopImmediatePropagation();
      window.location.assign(link.href);
    };
    const pop = (event: Event) => {
      // Closing what lies over the page is no step away from it.
      if (retired || traversalCovered()) return;
      event.stopImmediatePropagation();
      if (!letTraversalGo()) window.location.reload();
    };
    const letGo = takeTraversals(() => !retired, pop);
    const forget = noteUnsaved(() => !retired);
    window.addEventListener("beforeunload", unload);
    window.addEventListener(ACCOUNT_CHANGED_EVENT, account);
    window.addEventListener("popstate", pop, true);
    document.addEventListener("click", click, true);
    return () => {
      letGo();
      forget();
      window.removeEventListener("beforeunload", unload);
      window.removeEventListener(ACCOUNT_CHANGED_EVENT, account);
      window.removeEventListener("popstate", pop, true);
      document.removeEventListener("click", click, true);
    };
  }, [unsaved]);
}
