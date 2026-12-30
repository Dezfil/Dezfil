import { act, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { McpCheckResult } from '@/lib/mcp/check-result';
import { MCP_CLIENTS, clientGuide, type McpClientName } from '@/lib/mcp/client-guide';
import { HostElement, installDomHost } from '../testing/dom-host';
import { McpCard } from './McpCard';

const { check } = vi.hoisted(() => ({ check: vi.fn() }));
vi.mock('next/link', () => ({ default: ({ href, children }: { href: string; children: ReactNode }) => <a href={href}>{children}</a> }));
vi.mock('@/lib/mcp/connection', () => ({ checkMcpConnection: check }));

/** The card's three steps with a real choice of client, a clipboard that
 * answers or refuses, and the check's result handed in. */
const ENDPOINT = 'https://maps.example.test/api/mcp';
let host: ReturnType<typeof installDomHost>, root: ReturnType<typeof createRoot>, container: HostElement;
let written: string[], refuses: boolean;
beforeEach(async () => {
  written = []; refuses = false; check.mockReset();
  host = installDomHost();
  Object.assign(host.window, { location: { origin: 'https://maps.example.test' } });
  vi.stubGlobal('navigator', { clipboard: { writeText: async (text: string) => { if (refuses) throw new Error('refused'); written.push(text); } } });
  container = host.document.createElement('div');
  host.document.body.appendChild(container);
  root = createRoot(container as unknown as Element);
  await act(async () => root.render(<McpCard />));
});
afterEach(() => { act(() => root.unmount()); host.uninstall(); vi.unstubAllGlobals(); });

const buttons = (words: string) => container.querySelectorAll('button').filter(button => button.textContent === words);
const press = (button: HostElement) => act(async () => { button.click(); });
async function choose(client: McpClientName) {
  const select = container.querySelector('select')!;
  const key = Object.keys(select).find(name => name.startsWith('__reactProps$'))!;
  await act(async () => (select as unknown as Record<string, { onChange: (e: unknown) => void }>)[key].onChange({ target: { value: client } }));
}
/** What the Tab key meets inside the card, in its order. */
const stops = (within: HostElement = container): string[] => within.childNodes.flatMap(child => !(child instanceof HostElement) ? []
  : /^(SELECT|BUTTON|A)$/i.test(child.tagName) ? [child.getAttribute('aria-label') ?? child.textContent.trim()] : stops(child));

it('names what it is for, its address and the three steps in their order', () => {
  expect(container.querySelector('p')!.textContent).toBe(`Lets an AI client work in this Dezfil as you. Address: ${ENDPOINT}`);
  expect(container.querySelectorAll('h3').map(step => step.textContent)).toEqual(['1. Make a token', '2. Add Dezfil to your client', '3. Check that the server answers']);
  expect(container.textContent).toContain('Create it in the card above. Set DEZFIL_API_TOKEN to it where your client starts.');
});

it.each(MCP_CLIENTS)('%s: every box has a Copy of its own, and what to do stands after it', async client => {
  await choose(client);
  const { boxes, limitation } = clientGuide(client, ENDPOINT);
  const drawn = container.querySelectorAll('[role="group"]');
  expect(drawn.map(box => [box.getAttribute('aria-label'), box.querySelector('pre')!.textContent])).toEqual(boxes.map(box => [box.name, box.code]));
  for (const box of drawn) await press(box.querySelector('button')!);
  expect(written).toEqual(boxes.map(box => box.code));
  expect(drawn.map(box => box.querySelector('button')!.textContent)).toEqual(boxes.map(() => 'Copied'));
  let from = 0;
  for (const words of limitation ? [limitation] : boxes.flatMap(box => [box.code, box.then])) {
    const at = container.textContent!.indexOf(words, from);
    expect(at, words).toBeGreaterThanOrEqual(from);
    from = at + words.length;
  }
  expect(container.textContent!.indexOf('Client documentation', from)).toBeGreaterThan(0);
  expect(stops()).toEqual(['MCP client', ...boxes.map(() => 'Copied'), 'Client documentation', 'Check connection',
    'API reference', 'API contract and edit revisions', 'MCP server guide']);
});

it('says when the browser copies nothing, and says it no longer for another client', async () => {
  refuses = true;
  await press(buttons('Copy')[0]);
  const words = 'Copy is unavailable in this browser. Select the text to copy it.';
  expect(container.querySelectorAll('[role="status"]').map(status => status.textContent)).toContain(words);
  await choose('Codex');
  expect(container.textContent).not.toContain(words);
});

it('shows the result beside the button, and says what was tested only once something was', async () => {
  const tested = 'Tested from this browser. Your client uses its own token.';
  let answer: (result: McpCheckResult) => void = () => {};
  check.mockImplementation(() => new Promise<McpCheckResult>(resolve => { answer = resolve; }));
  expect(container.textContent).not.toContain(tested);
  const row = () => container.querySelector('[id="mcp-check"]')!;
  await press(buttons('Check connection')[0]);
  expect(check).toHaveBeenCalledWith(ENDPOINT);
  expect(row().querySelector('[role="status"]')!.textContent).toBe('Checking connection…');
  // It keeps the focus it was pressed with, and a second press starts nothing.
  expect([buttons('Check connection')[0].disabled, buttons('Check connection')[0].getAttribute('aria-disabled')]).toEqual([false, 'true']);
  await press(buttons('Check connection')[0]);
  expect(check).toHaveBeenCalledTimes(1);
  await act(async () => answer({ tools: 166 }));
  expect(row().querySelector('[role="status"]')!.textContent).toBe('Connected. 166 tools available.');
  expect(row().querySelector('[data-live]')).not.toBeNull();
  expect(container.textContent).toContain(tested);

  // A failure takes the result's place as the red note, and a new check takes the note away.
  await press(buttons('Check connection')[0]);
  await act(async () => answer({ failure: 'error' }));
  expect(row().querySelector('[role="status"]')!.textContent).toBe('');
  expect(container.querySelector('[role="alert"]')!.textContent).toBe('The MCP server answered with an error. Try again in a moment.');
  expect(container.textContent).toContain(tested);
  await press(buttons('Check connection')[0]);
  expect(container.querySelector('[role="alert"]')).toBeNull();
});
