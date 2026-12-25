"use client";
import { useEffect, useRef, useState } from "react";
import { EntryScreen } from "./EntryScreen";
import { EntryStage } from "./EntryStage";
import { START_ACTION } from "./StartSignIn";
import styles from "./EntryScreen.module.css";

/** How long the page waits for the sign-in service before it offers the
 * button after all. */
const STAYS_AFTER_MS = 10_000;

const WENT_KEY = "dezfil-went-straight-on";
const AGAIN_AFTER_MS = 30_000;

/**
 * Whether this tab may go on by itself: not twice within half a minute. A
 * service that answers with the mark again would otherwise send the browser
 * round and round. Where nothing can be remembered, cookies are blocked as a
 * rule, and signing in needs them.
 */
function mayGoOn(now = Date.now()): boolean {
  try {
    const went = Number(sessionStorage.getItem(WENT_KEY));
    if (went > now - AGAIN_AFTER_MS && went <= now) return false;
    sessionStorage.setItem(WENT_KEY, String(now));
    return true;
  } catch { return false; }
}

/**
 * The sign-in page for a person whom the sign-in service itself sent here:
 * it does at once what its button does. The mark that says so leaves the
 * address first, so the way back, or a reload, meets the page with its
 * button. The service decides who gets in, as ever; nothing else is taken
 * from the link.
 */
export function StraightIn() {
  const form = useRef<HTMLFormElement>(null);
  const [stays, setStays] = useState(false);
  useEffect(() => {
    window.history.replaceState(window.history.state, "", window.location.pathname);
    const stay = () => setStays(true);
    // Only as a page of its own, never inside another one.
    if (window.top !== window.self || !mayGoOn()) { stay(); return; }
    // The browser may keep the page as it was left and show it again on the way back.
    const back = (event: PageTransitionEvent) => { if (event.persisted) stay(); };
    window.addEventListener("pageshow", back);
    const timer = setTimeout(stay, STAYS_AFTER_MS);
    form.current?.submit();
    return () => { window.removeEventListener("pageshow", back); clearTimeout(timer); };
  }, []);
  if (stays) return <EntryScreen mode="external" />;
  return <EntryStage instance={null} subtitle="Maps, data and SQL on this instance.">
    <div className={styles.heading} role="status"><h1>Signing you in…</h1></div>
    <form ref={form} method="post" action={START_ACTION} hidden />
  </EntryStage>;
}
