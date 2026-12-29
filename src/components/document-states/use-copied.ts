"use client";

import { useCallback, useEffect, useState } from "react";

const TOLD_MS = 1600;

/** A copy button's words: what it does, then for a moment what came of it. */
export function useCopied(label: string): { words: string; copy: (text: string) => Promise<void> } {
  const [told, setTold] = useState<string | null>(null);
  useEffect(() => {
    if (told === null) return;
    const timer = setTimeout(() => setTold(null), TOLD_MS);
    return () => clearTimeout(timer);
  }, [told]);
  const copy = useCallback(async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setTold("Copied");
    } catch {
      setTold("Couldn’t copy");
    }
  }, []);
  return { words: told ?? label, copy };
}
