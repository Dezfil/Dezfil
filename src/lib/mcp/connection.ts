import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { checkFailure, type McpCheckResult } from './check-result';
export const MCP_CHECK_DEADLINE_MS = 10_000;
/** The same answer, which tells when the connection is lost while its body is still coming. */
function watched(answer: Response, broken: (error: unknown) => unknown): Response {
  if (!answer.body) return answer;
  const reader = answer.body.getReader();
  const body = new ReadableStream<Uint8Array>({
    async pull(to) {
      try { const { done, value } = await reader.read(); if (done) to.close(); else to.enqueue(value); }
      catch (error) { to.error(broken(error)); }
    },
    cancel: reason => reader.cancel(reason),
  });
  return new Response(body, { status: answer.status, statusText: answer.statusText, headers: answer.headers });
}
/** Read-only protocol operation usable independently of the MCP card in Settings.
 * A whole-check deadline owns initialization, pagination and held responses.
 */
export async function checkMcpConnection(endpoint: string, fetcher: typeof fetch = fetch): Promise<McpCheckResult> {
  const controller = new AbortController();
  const client = new Client({ name: 'dezfil-connection-check', version: '1' });
  let timer: ReturnType<typeof setTimeout> | undefined;
  let late = false, unanswered = false;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => { late = true; reject(new Error('The check ran into its deadline.')); controller.abort(); }, MCP_CHECK_DEADLINE_MS);
  });
  const connectAndCount = async () => {
    await client.connect(new StreamableHTTPClientTransport(new URL(endpoint), {
      fetch: async (input, init) => {
        const request = new Request(input, init);
        const signal = AbortSignal.any([controller.signal, request.signal]);
        const broken = (error: unknown) => { unanswered ||= !signal.aborted; return error; };
        try { return watched(await fetcher(new Request(request, { signal })), broken); }
        catch (error) { throw broken(error); }
      },
    }));
    const names = new Set<string>();
    let cursor: string | undefined;
    do {
      const listed = await client.listTools(cursor ? { cursor } : undefined);
      for (const tool of listed.tools) names.add(tool.name);
      cursor = listed.nextCursor;
    } while (cursor);
    return names.size;
  };
  try { return { tools: await Promise.race([connectAndCount(), deadline]) }; }
  catch { return { failure: checkFailure({ late, unanswered }) }; }
  finally { clearTimeout(timer); controller.abort(); void client.close().catch(() => {}); }
}
