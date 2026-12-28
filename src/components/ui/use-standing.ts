"use client";

import { useEffect, useState } from "react";

/** Whether `on` has stayed so for this long, for the one thing it is of: the
 * time starts anew for the next. */
export function useStanding(on: boolean, ms: number, of = ""): boolean {
  const [standing, setStanding] = useState<string | null>(null);
  if (standing !== null && (!on || standing !== of)) setStanding(null);
  useEffect(() => {
    if (!on) return;
    const timer = setTimeout(() => setStanding(of), ms);
    return () => clearTimeout(timer);
  }, [on, ms, of]);
  return on && standing === of;
}
