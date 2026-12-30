"use client";
import { useState, type ReactNode } from 'react';
import { Button } from '@/components/ui/Button';
import styles from './CodeBox.module.css';

/** Something to copy word for word: its text and Copy side by side in one
 * box, so the button never lies on the text, then what to do with it. While
 * `code` is null the instance's address is not known yet, and the box waits
 * with the path alone. */
export function CodeBox({ name, code, children }: { name: string; code: string | null; children?: ReactNode }) {
  const [told, setTold] = useState<'copied' | 'refused' | null>(null);
  async function copy() {
    try { await navigator.clipboard.writeText(code!); setTold('copied'); }
    catch { setTold('refused'); }
  }
  return <>
    <div className={styles.holder}>
      <div role="group" aria-label={name} className={styles.box}>
        <pre className={styles.configuration}><code>{code ?? '/api/mcp'}</code></pre>
        <Button className={styles.copy} onClick={copy} disabled={code === null}>{told === 'copied' ? 'Copied' : 'Copy'}</Button>
      </div>
      <p role="status" className={styles.refused}>{told === 'refused' && 'Copy is unavailable in this browser. Select the text to copy it.'}</p>
    </div>
    {children}
  </>;
}
