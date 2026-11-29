import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { ToolResultMessage, ToolSpec } from './providers/types';

export interface ShopdeskConnection {
  tools: ToolSpec[];
  call(id: string, name: string, args: unknown): Promise<ToolResultMessage>;
  close(): Promise<void>;
}

/** Open an MCP session to ShopDesk as one agent identity. */
export async function connectShopdesk(serverUrl: string, runId: string, agentModel: string): Promise<ShopdeskConnection> {
  const client = new Client({ name: 'toolsmith-runner', version: '0.1.0' });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`${serverUrl.replace(/\/+$/, '')}/mcp`), {
      requestInit: { headers: { 'x-agent-id': runId, 'x-agent-model': agentModel } },
    }),
  );
  const { tools } = await client.listTools();
  return {
    tools: tools.map((tool) => ({
      name: tool.name,
      description: tool.description ?? '',
      inputSchema: tool.inputSchema as Record<string, unknown>,
    })),
    async call(id, name, args) {
      try {
        const result = await client.callTool({ name, arguments: (args ?? {}) as Record<string, unknown> });
        const content = (result.content as { type: string; text?: string }[])
          .map((part) => (part.type === 'text' ? (part.text ?? '') : `[${part.type}]`))
          .join('\n');
        return { id, content, isError: result.isError === true };
      } catch (error) {
        return { id, content: `Tool call failed: ${error instanceof Error ? error.message : String(error)}`, isError: true };
      }
    },
    close: () => client.close(),
  };
}
