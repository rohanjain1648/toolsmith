export interface ToolSpec {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

export interface ToolCall {
  id: string;
  name: string;
  args: unknown;
}

export interface ToolResultMessage {
  id: string;
  content: string;
  isError: boolean;
}

export interface AgentTurn {
  text?: string;
  toolCalls: ToolCall[];
  /** the model finished (no more tool calls) */
  done: boolean;
}

export interface Usage {
  input: number;
  output: number;
}

/** A model the runner drives turn by turn through ShopDesk's MCP tools. One instance per session. */
export interface LoopProvider {
  kind: 'loop';
  id: string;
  model: string;
  start(system: string, tools: ToolSpec[], user: string): Promise<AgentTurn>;
  continue(results: ToolResultMessage[]): Promise<AgentTurn>;
  usage(): Usage;
}

/** A real MCP client that runs the whole session itself (Claude Code headless). */
export interface ExternalProvider {
  kind: 'external';
  id: string;
  model: string;
  run(options: { serverUrl: string; runId: string; prompt: string; system: string }): Promise<{ usage: Usage; turns: number; text: string }>;
}

export type Provider = LoopProvider | ExternalProvider;
