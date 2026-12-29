"use client";

import { createContext, useContext, type ReactNode } from "react";

/** The instance's time limit for one query, as its page was served. Without
 * one, the longest that an admin can set. */
const QueryLimit = createContext(600_000);

export function QueryLimitProvider({ ms, children }: { ms: number; children: ReactNode }) {
  return <QueryLimit.Provider value={ms}>{children}</QueryLimit.Provider>;
}

export const useQueryLimitMs = (): number => useContext(QueryLimit);
