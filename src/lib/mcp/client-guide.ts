/** How each client is given this instance: the boxes to copy, in the order
 * they are used, and what to do with each. The visible instance supplies the
 * endpoint, and every client reads the token from its own environment. */
export const MCP_CLIENTS = ['Claude Code', 'Codex', 'Cursor', 'Claude Desktop'] as const;
export type McpClientName = typeof MCP_CLIENTS[number];
export interface ClientBox {
  /** What the box holds, for a reader who cannot see which client is chosen. */
  name: string;
  code: string;
  /** What to do with it, shown under the box. */
  then: string;
}
export interface ClientGuide {
  /** Empty for a client that is not supported. */
  boxes: readonly ClientBox[];
  /** Shown in place of a box: why the client is not supported, and what to use. */
  limitation?: string;
  source: string;
}
export function clientGuide(client: McpClientName, endpoint: string): ClientGuide {
  const quoted = "'" + endpoint.replaceAll("'", "'\\''") + "'";
  if (client === 'Claude Code') return {
    boxes: [{
      name: 'Claude Code command',
      code: `claude mcp add --transport http dezfil ${quoted}` + " --header 'Authorization: Bearer ${DEZFIL_API_TOKEN}'",
      then: 'Run it in your terminal. In Claude Code, open /mcp to see the connection.',
    }],
    source: 'https://code.claude.com/docs/en/mcp',
  };
  if (client === 'Codex') return {
    boxes: [{
      name: 'Codex command',
      code: `codex mcp add dezfil --url ${quoted} --bearer-token-env-var DEZFIL_API_TOKEN`,
      then: 'Run it in your terminal, or add this to ~/.codex/config.toml:',
    }, {
      name: 'Codex config.toml',
      code: `[mcp_servers.dezfil]\nurl = ${JSON.stringify(endpoint)}\nbearer_token_env_var = "DEZFIL_API_TOKEN"`,
      then: 'In Codex, open /mcp to see active servers.',
    }],
    source: 'https://developers.openai.com/codex/mcp',
  };
  if (client === 'Cursor') return {
    boxes: [{
      name: 'Cursor mcp.json',
      code: JSON.stringify({ mcpServers: { dezfil: { url: endpoint, headers: { Authorization: "Bearer ${env:DEZFIL_API_TOKEN}" } } } }, null, 2),
      then: 'Add this entry to .cursor/mcp.json in your project, or ~/.cursor/mcp.json for all projects. Open Customize, then MCP, to see the server and its tools.',
    }],
    source: 'https://cursor.com/docs/mcp',
  };
  return {
    boxes: [],
    limitation: 'Unsupported: remote custom connectors do not provide this account-token configuration. They also connect from the cloud and cannot reach a private local instance. Use a client that can send an account API token in the Authorization header.',
    source: 'https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp',
  };
}
