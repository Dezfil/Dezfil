"use client";

import { useEffect, useState } from "react";

/** Whether `on` has stayed so for this long. */
export function useStanding(on: boolean, ms: number): boolean {
  const [standing, setStanding] = useState(false);
  if (!on && standing) setStanding(false);
  useEffect(() => {
    if (!on) return;
    const timer = setTimeout(() => setStanding(true), ms);
    return () => clearTimeout(timer);
  }, [on, ms]);
  return on && standing;
}
