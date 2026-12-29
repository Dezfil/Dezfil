"use client";

import Link from "next/link";
import { useState } from "react";
import { brokenDetail, brokenPage } from "./broken-page";
import { Button } from "./ui/Button";
import { TechnicalDetail } from "./ui/ErrorNote";
import { unsavedKnown } from "./unsaved-note";
import styles from "./BrokenPage.module.css";

/**
 * The card in the place of a page that broke while it was drawn. Reload is
 * the way on: what broke is drawn again from what the server holds. Where the
 * `frame` broke too, the card stands alone and its link loads what it opens.
 */
export function BrokenPage({ error, pathname, frame = false }: { error: unknown; pathname: string | null; frame?: boolean }) {
  // As the page left it: its own parts are gone once the card stands.
  const [unsaved] = useState(unsavedKnown);
  const { title, text, back } = brokenPage(pathname, unsaved);
  const detail = brokenDetail(error);
  const card = (
    <div className={styles.card} data-broken-page>
      <div role="alert">
        <h1>{title}</h1>
        <p>{text}</p>
      </div>
      <div className={styles.ways}>
        <Button variant="primary" size="chrome" onClick={() => window.location.reload()}>Reload</Button>
        {frame ? <a className={styles.back} href={back.href}>{back.says}</a> : <Link className={styles.back} href={back.href}>{back.says}</Link>}
      </div>
      {detail && <TechnicalDetail className={styles.detail} detail={detail} />}
    </div>
  );
  return frame ? <main className={styles.alone}>{card}</main> : card;
}
