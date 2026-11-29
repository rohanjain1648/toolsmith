import type { AgentTurn, LoopProvider, ToolResultMessage, ToolSpec, Usage } from './types';

interface ChatMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string | null;
  tool_calls?: { id: string; type: 'function'; function: { name: string; arguments: string } }[];
  tool_call_id?: string;
}

interface ChatResponse {
  choices: { finish_reason: string; message: ChatMessage }[];
  usage?: { prompt_tokens?: number; completion_tokens?: number };
}

const RETRY_DELAYS_MS = [1000, 2000, 4000, 8000];

/**
 * Any OpenAI-compatible chat-completions endpoint with function calling:
 * OpenAI, Groq, OpenRouter, Together, Gemini's OpenAI endpoint, Ollama, vLLM…
 * Lets the experiment include agents built on other model families.
 */
export function createOpenAIProvider(
  model: string,
  options: { apiKey?: string; baseUrl?: string; fetch?: typeof fetch } = {},
): LoopProvider {
  const baseUrl = (options.baseUrl ?? process.env.OPENAI_BASE_URL ?? 'https://api.openai.com/v1').replace(/\/+$/, '');
  const apiKey = options.apiKey ?? process.env.OPENAI_API_KEY ?? '';
  const fetchImpl = options.fetch ?? fetch;
  const messages: ChatMessage[] = [];
  let tools: { type: 'function'; function: { name: string; description: string; parameters: Record<string, unknown> } }[] = [];
  const usage: Usage = { input: 0, output: 0 };

  async function post(body: unknown): Promise<ChatResponse> {
    for (let attempt = 0; ; attempt++) {
      const response = await fetchImpl(`${baseUrl}/chat/completions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}) },
        body: JSON.stringify(body),
      });
      if (response.ok) return (await response.json()) as ChatResponse;
      const retryable = response.status === 429 || response.status >= 500;
      if (!retryable || attempt >= RETRY_DELAYS_MS.length) {
        throw new Error(`${baseUrl} returned ${response.status}: ${(await response.text()).slice(0, 300)}`);
      }
      await new Promise((resolve) => setTimeout(resolve, RETRY_DELAYS_MS[attempt]));
    }
  }

  async function send(): Promise<AgentTurn> {
    const response = await post({ model, messages, tools, tool_choice: 'auto' });
    usage.input += response.usage?.prompt_tokens ?? 0;
    usage.output += response.usage?.completion_tokens ?? 0;
    const choice = response.choices[0];
    if (choice === undefined) return { toolCalls: [], done: true };
    const message = choice.message;
    messages.push({
      role: 'assistant',
      content: message.content ?? null,
      ...(message.tool_calls?.length ? { tool_calls: message.tool_calls } : {}),
    });
    const toolCalls = (message.tool_calls ?? []).map((call) => {
      let args: unknown;
      try {
        args = JSON.parse(call.function.arguments || '{}');
      } catch {
        args = { _unparseable_arguments: call.function.arguments };
      }
      return { id: call.id, name: call.function.name, args };
    });
    return {
      ...(message.content ? { text: message.content } : {}),
      toolCalls,
      done: toolCalls.length === 0,
    };
  }

  return {
    kind: 'loop',
    id: 'openai',
    model,
    async start(system: string, toolSpecs: ToolSpec[], user: string) {
      tools = toolSpecs.map((tool) => ({
        type: 'function',
        function: { name: tool.name, description: tool.description, parameters: tool.inputSchema },
      }));
      messages.push({ role: 'system', content: system }, { role: 'user', content: user });
      return send();
    },
    async continue(results: ToolResultMessage[]) {
      for (const result of results) messages.push({ role: 'tool', tool_call_id: result.id, content: result.content });
      return send();
    },
    usage: () => ({ ...usage }),
  };
}
