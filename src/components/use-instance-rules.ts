"use client";

import { useEffect, useState } from "react";
import { ruleRefusal, type RuleKey, type WhoMayRule } from "@/lib/settings/instance-rules";
import { storageFullLine, type StorageState } from "@/lib/system/storage-answer";

/** What a screen knows of one instance rule and of the person reading it:
 * each null until its read answers, and null for good when it fails. */
interface RuleReads {
  readonly value: unknown;
  readonly admin: boolean | null;
}

async function readJson(url: string): Promise<unknown> {
  const response = await fetch(url, { cache: "no-store" });
  if (!response.ok) throw new Error(url);
  return response.json();
}

/**
 * The sentence a screen shows beside an action one of the "who may" rules
 * holds back for the signed-in person, or null when the rule lets them
 * through. The rule comes from the runtime read and the person's role from
 * their account, each read once per mount. Until both answer, or when
 * either fails, the screen draws as it always has: the server refuses
 * what the rule refuses either way.
 */
export function useRuleRefusal(key: WhoMayRule): string | null {
  const [reads, setReads] = useState<RuleReads>({ value: null, admin: null });
  useEffect(() => {
    let cancelled = false;
    readJson("/api/config").then(config => {
      const rules = (config as { rules?: Record<string, unknown> }).rules;
      if (!cancelled && rules && typeof rules === "object") setReads(current => ({ ...current, value: rules[key] ?? null }));
    }).catch(() => { /* without the rule the screen draws as it always has */ });
    readJson("/api/account").then(body => {
      const admin = (body as { account?: { isAdmin?: unknown } }).account?.isAdmin;
      if (!cancelled && typeof admin === "boolean") setReads(current => ({ ...current, admin }));
    }).catch(() => { /* without the account the screen draws as it always has */ });
    return () => { cancelled = true; };
  }, [key]);
  return reads.value === null || reads.admin === null ? null : ruleRefusal(key, reads.value, reads.admin);
}

/**
 * One of the instance's rules as the runtime read reports it to the
 * signed-in person, or null until the read answers and for good when it
 * fails, read once per mount. A screen that follows it draws as it always
 * has while it is null.
 */
export function useInstanceRule(key: RuleKey): unknown {
  const [value, setValue] = useState<unknown>(null);
  useEffect(() => {
    let cancelled = false;
    readJson("/api/config").then(config => {
      const rules = (config as { rules?: Record<string, unknown> }).rules;
      if (!cancelled && rules && typeof rules === "object") setValue(rules[key] ?? null);
    }).catch(() => { /* without the rule the screen draws as it always has */ });
    return () => { cancelled = true; };
  }, [key]);
  return value;
}

/** Whether public access is paused, as the runtime read reports it: false
 * until the read answers and when it fails, read once per mount. */
export function usePublicAccessPaused(): boolean {
  const [paused, setPaused] = useState(false);
  useEffect(() => {
    let cancelled = false;
    readJson("/api/config").then(config => {
      if (!cancelled) setPaused((config as { publicAccessPaused?: unknown }).publicAccessPaused === true);
    }).catch(() => { /* without the read the screen draws as it always has */ });
    return () => { cancelled = true; };
  }, []);
  return paused;
}

const grouped = (count: number) => new Intl.NumberFormat("en-US").format(count);

/** Where the instance stands against a count limit, "n of m", or null with no limit set. */
export function limitMark(read: { readonly limit: number; readonly count: number } | undefined): string | null {
  return read && read.limit > 0 ? `${grouped(read.count)} of ${grouped(read.limit)}` : null;
}

/**
 * The mark a list heading shows, read from the runtime read each time
 * `revision` changes, what the page knows has moved its count, its list or a
 * refusal, and when the person comes back to the tab, since a change made
 * elsewhere moves the count too. Nothing is read while it is null, before the
 * page's own list has answered. Null while no limit is set, until the read
 * answers, and when the first read fails; a later failure keeps the mark there is.
 */
export function useLimitMark(of: "maps" | "projects" | "people", revision: string | null): string | null {
  const [mark, setMark] = useState<string | null>(null);
  useEffect(() => {
    if (revision === null) return;
    let latest = 0;
    const read = () => {
      const asked = ++latest;
      readJson("/api/config").then(config => {
        const limits = (config as { instanceLimits?: Record<string, { limit: number; count: number }> }).instanceLimits;
        if (asked === latest) setMark(limitMark(limits?.[of]));
      }).catch(() => { /* without the read the heading draws no new mark */ });
    };
    read();
    window.addEventListener("focus", read);
    return () => { latest = -1; window.removeEventListener("focus", read); };
  }, [of, revision]);
  return mark;
}

/**
 * Each answer of the runtime read about the storage state, null when it
 * carries none: read when the screen opens, each time `revision` changes, what
 * the screen knows may have moved the free space, and when the person comes
 * back to the tab. Only the latest question's answer is passed on; a failed
 * read passes nothing on. `answered` must keep its identity across renders.
 */
export function useStorageAnswers(revision: string | number, answered: (state: StorageState | null) => void): void {
  useEffect(() => {
    let latest = 0;
    const read = () => {
      const asked = ++latest;
      readJson("/api/config").then(config => {
        const storage = (config as { storage?: StorageState }).storage;
        if (asked === latest) answered(typeof storage?.full === "boolean" ? storage : null);
      }).catch(() => { /* without the read the screen draws what it knew */ });
    };
    read();
    window.addEventListener("focus", read);
    return () => { latest = -1; window.removeEventListener("focus", read); };
  }, [revision, answered]);
}

/** The storage state as the runtime read last answered it: null until the
 * read answers and when the first read fails; a later failure keeps the state
 * there is. */
export function useStorageState(revision: string | number = 0): StorageState | null {
  const [state, setState] = useState<StorageState | null>(null);
  useStorageAnswers(revision, setState);
  return state;
}

/** The one line the Data page and Add data show while storage is full, or null. */
export function useStorageFullLine(revision: string | number = 0): string | null {
  const state = useStorageState(revision);
  return state?.full ? storageFullLine(state) : null;
}
