import type { ReactNode } from "react";
import { LogoMark } from "../LogoMark";
import styles from "./PublishedView.module.css";

/** The page while it has no map to show: it is being read, could not be, or
 * is not there, where `gone` stands. A preview's card stays over all three. */
export function WithoutMap({ status, gone, card }: { status: "loading" | "notfound" | "error"; gone?: ReactNode; card?: ReactNode }) {
  return (
    <>
      {status === "notfound" ? gone : (
        <div className={styles.splash}>
          {status === "loading" ? (
            <>
              <LogoMark size={30} motion="shimmer" />
              <span className={styles.splashText}>Loading map…</span>
            </>
          ) : (
            <p className={styles.notfoundText}>The map could not load.</p>
          )}
        </div>
      )}
      {card && <div className={styles.aloneCard}>{card}</div>}
    </>
  );
}
