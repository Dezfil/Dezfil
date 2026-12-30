import { formatCount } from "../api";

/** "1 row", "2 rows", "1,204 rows". */
export const counted = (n: number, one: string) => `${formatCount(n)} ${one}${n === 1 ? "" : "s"}`;
