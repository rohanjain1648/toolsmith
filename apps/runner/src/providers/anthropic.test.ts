import type Anthropic from '@anthropic-ai/sdk';
import { describe, expect, it } from 'vitest';
import { createAnthropicProvider } from './anthropic';

const tools = [{ name: 'get_order', description: 'Get an order.', inputSchema: { type: 'object', properties: { order_id: { type: 'string' } } } }];

function fakeCreate(replies: Partial<Anthropic.Beta.BetaMessage>[]) {
  const requests: Anthropic.Beta.MessageCreateParamsNonStreaming[] = [];
  const create = async (params: Anthropic.Beta.MessageCreateParamsNonStreaming) => {
    requests.push(structuredClone(params));
    return replies.shift() as Anthropic.Beta.BetaMessage;
  };
  return { requests, create };
}

describe('Anthropic provider', () => {
  it('maps tool_use blocks and returns tool_result blocks with is_error', async () => {
    const assistantContent = [
      { type: 'thinking', thinking: '', signature: 'sig' },
      { type: 'tool_use', id: 'tu1', name: 'get_order', input: { order_id: 'ORD-10001' } },
    ];
    const fake = fakeCreate([
      { content: assistantContent as never, stop_reason: 'tool_use', usage: { input_tokens: 300, output_tokens: 40 } as never },
      { content: [{ type: 'text', text: 'Refunded.' }] as never, stop_reason: 'end_turn', usage: { input_tokens: 350, output_tokens: 15 } as never },
    ]);
    const provider = createAnthropicProvider('claude-opus-5-5', { create: fake.create });

    const first = await provider.start('system prompt', tools, 'help');
    expect(first).toEqual({ toolCalls: [{ id: 'tu1', name: 'get_order', args: { order_id: 'ORD-10001' } }], done: false });
    expect(fake.requests[0]).toMatchObject({
      model: 'claude-opus-5-5',
      system: 'system prompt',
      messages: [{ role: 'user', content: 'help' }],
      tools: [{ name: 'get_order', description: 'Get an order.', input_schema: tools[0]!.inputSchema }],
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
    });

    const second = await provider.continue([{ id: 'tu1', content: 'Order not found.', isError: true }]);
    expect(second).toEqual({ text: 'Refunded.', toolCalls: [], done: true });
    // the full assistant content (thinking included) is echoed back, then the results
    expect(fake.requests[1]!.messages.slice(1)).toEqual([
      { role: 'assistant', content: assistantContent },
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'tu1', content: 'Order not found.', is_error: true }] },
    ]);
    expect(provider.usage()).toEqual({ input: 650, output: 55 });
  });

  it('does not request fallbacks for models without server-side fallback', async () => {
    const fake = fakeCreate([{ content: [{ type: 'text', text: 'hi' }] as never, stop_reason: 'end_turn', usage: { input_tokens: 1, output_tokens: 1 } as never }]);
    await createAnthropicProvider('claude-haiku-5-5', { create: fake.create }).start('s', tools, 'u');
    expect(fake.requests[0]).not.toHaveProperty('fallbacks');
    expect(fake.requests[0]).not.toHaveProperty('betas');
  });

  it('treats a refusal as the end of the conversation', async () => {
    const fake = fakeCreate([{ content: [] as never, stop_reason: 'refusal', usage: { input_tokens: 5, output_tokens: 0 } as never }]);
    const turn = await createAnthropicProvider('claude-opus-5-5', { create: fake.create }).start('s', tools, 'u');
    expect(turn).toEqual({ text: '[refused]', toolCalls: [], done: true });
  });
});
