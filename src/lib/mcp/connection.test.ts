import { afterEach, expect, it, vi } from 'vitest';
import { buildMcpFetchHandler } from './handler';
import { buildOpenApiDocument } from '@/lib/api/openapi';
import { documentedTools } from './contract-oracle';
import { checkMcpConnection } from './connection';
import { clientGuide, type McpClientName } from './client-guide';
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });
function fixture() {
  const handler = buildMcpFetchHandler();
  const methods: string[] = []; let productCalls = 0;
  const fetcher: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    if (new URL(request.url).pathname !== '/api/mcp') { productCalls++; throw new Error('A connection check dispatched a product call'); }
    if (request.method === 'POST') methods.push((await request.clone().json()).method);
    return handler.fetch(request);
  };
  return { fetcher, methods, productCalls: () => productCalls };
}
it('initializes the real handler and counts the received tools with zero product/provider calls', async () => {
  const server = fixture();
  const result = await checkMcpConnection('http://localhost:3307/api/mcp', server.fetcher);
  expect(result).toEqual({ tools: documentedTools(buildOpenApiDocument()).length });
  expect(server.methods).toContain('initialize'); expect(server.methods).toContain('tools/list');
  expect(server.methods).not.toContain('tools/call'); expect(server.productCalls()).toBe(0);
});
it('a held initialization remains pending until 10 seconds, settles by its bound and permits a real retry', async () => {
  vi.useFakeTimers(); const server = fixture(); let hold = true, aborted = 0, settled = false;
  // A real fetch retains its request until settlement. Keep that lifetime in
  // this fake transport too: Request's abort followers may be weakly held.
  const requests: Request[] = [];
  const fetcher: typeof fetch = (input, init) => hold ? new Promise((_, reject) => {
    const request = input instanceof Request ? input : new Request(input, init);
    requests.push(request);
    request.signal.addEventListener('abort', () => { aborted++; reject(new DOMException('fixture', 'AbortError')); }, { once: true });
  }) : server.fetcher(input, init);
  const pending = checkMcpConnection('http://localhost:3307/api/mcp', fetcher).finally(() => { settled = true; });
  await vi.advanceTimersByTimeAsync(9999); expect(settled).toBe(false);
  expect(requests).toHaveLength(1); expect(requests[0].signal.aborted).toBe(false);
  await vi.advanceTimersByTimeAsync(1); expect(await pending).toEqual({ failure: 'timeout' }); expect(aborted).toBe(1);
  expect(requests[0].signal.aborted).toBe(true);
  hold = false; vi.useRealTimers();
  expect(await checkMcpConnection('http://localhost:3307/api/mcp', fetcher)).toEqual({ tools: documentedTools(buildOpenApiDocument()).length });
  expect(server.productCalls()).toBe(0); expect(server.methods).not.toContain('tools/call');
});
it('a request that nobody answers is a server out of reach, and what broke stays unsaid', async () => {
  expect(await checkMcpConnection('http://localhost:3307/api/mcp', async () => { throw new Error('/private/fixture-stack'); })).toEqual({ failure: 'unreachable' });
});
it('losing the connection between the first answer and the list is a server out of reach', async () => {
  const server = fixture();
  const fetcher: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    if (request.method === 'POST' && (await request.clone().json()).method === 'tools/list') throw new TypeError('Failed to fetch');
    return server.fetcher(request);
  };
  expect(await checkMcpConnection('http://localhost:3307/api/mcp', fetcher)).toEqual({ failure: 'unreachable' });
});
it('losing the connection in the middle of an answer is a server out of reach', async () => {
  const half = () => new Response(new ReadableStream<Uint8Array>({ start: to => to.enqueue(new TextEncoder().encode('{"jsonrpc":')), pull: to => to.error(new TypeError('network error')) }, { highWaterMark: 0 }),
    { headers: { 'content-type': 'application/json' } });
  expect(await checkMcpConnection('http://localhost:3307/api/mcp', async () => half())).toEqual({ failure: 'unreachable' });
});
it.each([
  ['a refusal', () => Response.json({ error: { code: 'authentication_required', message: 'Sign in.' } }, { status: 401 })],
  ['a server error', () => new Response('upstream', { status: 502 })],
  ['an answer that is not the protocol', () => new Response('<!doctype html>', { status: 200, headers: { 'content-type': 'text/html' } })],
  ['a protocol error', () => Response.json({ jsonrpc: '2.0', id: 0, error: { code: -32603, message: 'Internal error' } })],
])('%s is a server that answered with an error', async (_name, answer) => {
  expect(await checkMcpConnection('http://localhost:3307/api/mcp', async () => answer())).toEqual({ failure: 'error' });
});
it('configurations retain the displayed origin and port, including IPv6', () => {
  for (const endpoint of ['http://localhost:3377/api/mcp', 'https://maps.example.test:8443/api/mcp', 'http://[::1]:3388/api/mcp']) {
    const codes = (client: McpClientName) => clientGuide(client, endpoint).boxes.map(box => box.code);
    expect(codes('Claude Code')).toEqual([`claude mcp add --transport http dezfil '${endpoint}'` + " --header 'Authorization: Bearer ${DEZFIL_API_TOKEN}'"]);
    const [command, codex] = codes('Codex');
    expect(command).toBe(`codex mcp add dezfil --url '${endpoint}' --bearer-token-env-var DEZFIL_API_TOKEN`);
    expect(codex.split('\n')[0]).toBe('[mcp_servers.dezfil]');
    expect(JSON.parse(codex.split('url = ')[1].split('\n')[0])).toBe(endpoint);
    expect(JSON.parse(codes('Cursor')[0])).toEqual({ mcpServers: { dezfil: { url: endpoint, headers: { Authorization: 'Bearer ${env:DEZFIL_API_TOKEN}' } } } });
    expect(codes('Claude Desktop')).toEqual([]);
  }
});
