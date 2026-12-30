"use client";
import Link from 'next/link';
import { useId, useState, useSyncExternalStore, type ReactNode } from 'react';
import { Button } from '@/components/ui/Button';
import { ErrorNote } from '@/components/ui/ErrorNote';
import { Select } from '@/components/ui/Field';
import { ExternalIcon } from '@/components/ui/icons';
import { StatusDot } from '@/components/ui/Status';
import { MCP_GUIDE_URL } from '@/lib/docs-site';
import { checkWords, type McpCheckResult } from '@/lib/mcp/check-result';
import { MCP_CLIENTS, clientGuide, type McpClientName } from '@/lib/mcp/client-guide';
import { checkMcpConnection } from '@/lib/mcp/connection';
import { CodeBox } from './CodeBox';
import { Note, SettingsCard } from './SettingsCard';
import cardStyles from './SettingsCard.module.css';
import styles from './McpCard.module.css';

const subscribe = () => () => {};
const visibleEndpoint = () => new URL('/api/mcp', window.location.origin).href;
const serverEndpoint = () => '';

/** The MCP server card, under the person's tokens: what it is for and this
 * instance's address, then the three steps that connect a client. The same
 * endpoint supplies the address, the configurations and the read-only check,
 * which runs with the browser's own session. */
export function McpCard() {
  const tested = useId();
  const endpoint = useSyncExternalStore(subscribe, visibleEndpoint, serverEndpoint);
  const [client, setClient] = useState<McpClientName>('Claude Code');
  const [checking, setChecking] = useState(false);
  const [result, setResult] = useState<McpCheckResult | null>(null);
  const guide = clientGuide(client, endpoint);
  const documentation = <a href={guide.source} className={cardStyles.link}>Client documentation</a>;
  const asked = checking || result !== null;
  async function connect() {
    if (checking) return;
    setChecking(true); setResult(null);
    setResult(await checkMcpConnection(endpoint));
    setChecking(false);
  }
  return <SettingsCard id="mcp" title="MCP server" headingId="mcp-heading">
    <p className={styles.lead}>Lets an AI client work in this Dezfil as you. Address: <code>{endpoint || '/api/mcp'}</code></p>
    <Step title="1. Make a token">
      <Note>Create it in the card above. Set <code>DEZFIL_API_TOKEN</code> to it where your client starts.</Note>
    </Step>
    <Step title="2. Add Dezfil to your client">
      <div id="set-mcp-client" className={cardStyles.field}>
        <Select aria-label="MCP client" className={cardStyles.pick} value={client} onChange={event => setClient(event.target.value as McpClientName)}>
          {MCP_CLIENTS.map(name => <option key={name}>{name}</option>)}
        </Select>
      </div>
      {guide.boxes.map((box, index) => <CodeBox key={box.name} name={box.name} code={endpoint ? box.code : null}>
        <Note>{box.then}{index === guide.boxes.length - 1 && <> {documentation}</>}</Note>
      </CodeBox>)}
      {guide.limitation && <Note>{guide.limitation} {documentation}</Note>}
    </Step>
    <Step title="3. Check that the server answers">
      <div id="mcp-check" className={cardStyles.actions}>
        <Button onClick={connect} busy={checking} keepsFocus disabled={!endpoint} aria-describedby={asked ? tested : undefined}>Check connection</Button>
        <span role="status" className={styles.status}>
          {checking ? 'Checking connection…' : result && 'tools' in result && <StatusDot tone="live" className={styles.connected} state={checkWords(result)} />}
        </span>
      </div>
      {result && 'failure' in result && <ErrorNote message={checkWords(result)} />}
      {asked && <Note id={tested}>Tested from this browser. Your client uses its own token.</Note>}
    </Step>
    <Note>
      <Link href="/developer" className={cardStyles.link}>API reference</Link>
      {' · '}
      <a href="/api/openapi.json" className={cardStyles.link}>API contract and edit revisions</a>
      {' · '}
      <a href={MCP_GUIDE_URL} target="_blank" rel="noreferrer" className={`${cardStyles.link} ${styles.external}`}>MCP server guide <ExternalIcon /></a>
    </Note>
  </SettingsCard>;
}

function Step({ title, children }: { title: string; children: ReactNode }) {
  return <div className={styles.step}><h3>{title}</h3>{children}</div>;
}
