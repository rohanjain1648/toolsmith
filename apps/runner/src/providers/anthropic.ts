import Anthropic from '@anthropic-ai/sdk';
import type { AgentTurn, LoopProvider, ToolResultMessage, ToolSpec, Usage } from './types';

type CreateMessage = (params: Anthropic.Beta.MessageCreateParamsNonStreaming) => Promise<Anthropic.Beta.BetaMessage>;

/** Models that accept server-side refusal fallbacks in the `"default"` form on the Claude API. */
const FALLBACK_MODELS = new Set(['claude-fable-5-1', 'claude-opus-5-5', 'claude-opus-5', 'claude-sonnet-5-5']);
const FALLBACK_BETA = 'server-side-fallback-2026-07-01';

/**
 * Claude through the Messages API with ShopDesk's tools. Thinking runs adaptively by
 * default on current models; the full assistant content (thinking blocks included)
 * is echoed back each turn, so the history stays append-only.
 */
export function createAnthropicProvider(model: string, options: { create?: CreateMessage } = {}): LoopProvider {
  let create = options.create;
  if (create === undefined) {
    const client = new Anthropic({ maxRetries: 5 });
    create = (params) => client.beta.messages.create(params);
  }
  const messages: Anthropic.Beta.BetaMessageParam[] = [];
  let system = '';
  let tools: Anthropic.Beta.BetaTool[] = [];
  const usage: Usage = { input: 0, output: 0 };

  async function send(): Promise<AgentTurn> {
    const response = await create!({
      model,
      max_tokens: 16_000,
      system,
      tools,
      messages,
      ...(FALLBACK_MODELS.has(model) ? { betas: [FALLBACK_BETA], fallbacks: 'default' as const } : {}),
    });
    usage.input += response.usage.input_tokens + (response.usage.cache_read_input_tokens ?? 0) + (response.usage.cache_creation_input_tokens ?? 0);
    usage.output += response.usage.output_tokens;

    if (response.stop_reason === 'refusal') return { text: '[refused]', toolCalls: [], done: true };
    messages.push({ role: 'assistant', content: response.content as Anthropic.Beta.BetaContentBlockParam[] });

    const toolCalls = response.content.flatMap((block) =>
      block.type === 'tool_use' ? [{ id: block.id, name: block.name, args: block.input }] : [],
    );
    const text = response.content.flatMap((block) => (block.type === 'text' ? [block.text] : [])).join('\n');
    return {
      ...(text === '' ? {} : { text }),
      toolCalls,
      done: response.stop_reason !== 'tool_use' || toolCalls.length === 0,
    };
  }

  return {
    kind: 'loop',
    id: 'anthropic',
    model,
    async start(systemPrompt: string, toolSpecs: ToolSpec[], user: string) {
      system = systemPrompt;
      tools = toolSpecs.map((tool) => ({
        name: tool.name,
        description: tool.description,
        input_schema: tool.inputSchema as Anthropic.Beta.BetaTool.InputSchema,
      }));
      messages.push({ role: 'user', content: user });
      return send();
    },
    async continue(results: ToolResultMessage[]) {
      messages.push({
        role: 'user',
        content: results.map((result) => ({
          type: 'tool_result' as const,
          tool_use_id: result.id,
          content: result.content,
          is_error: result.isError,
        })),
      });
      return send();
    },
    usage: () => ({ ...usage }),
  };
}
