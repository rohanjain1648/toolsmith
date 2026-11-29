import { describe, expect, it } from 'vitest';
import { createOpenAIProvider } from './openai';

const tools = [{ name: 'get_order', description: 'Get an order.', inputSchema: { type: 'object', properties: { order_id: { type: 'string' } } } }];

function fakeFetch(replies: unknown[]) {
  const requests: Record<string, unknown>[] = [];
  const fetchImpl = async (_url: string | URL | Request, init?: RequestInit) => {
    requests.push(JSON.parse(String(init?.body)));
    return new Response(JSON.stringify(replies.shift()), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  return { requests, fetch: fetchImpl as typeof fetch };
}

describe('OpenAI-compatible provider', () => {
  it('maps tool calls, tool results and usage', async () => {
    const fake = fakeFetch([
      {
        choices: [{ finish_reason: 'tool_calls', message: { role: 'assistant', content: null, tool_calls: [{ id: 't1', type: 'function', function: { name: 'get_order', arguments: '{"order_id":"ORD-10001"}' } }] } }],
        usage: { prompt_tokens: 100, completion_tokens: 20 },
      },
      { choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: 'Done.' } }], usage: { prompt_tokens: 150, completion_tokens: 10 } },
    ]);
    const provider = createOpenAIProvider('gpt-test', { apiKey: 'k', baseUrl: 'http://llm.test/v1', fetch: fake.fetch });
    const first = await provider.start('system', tools, 'hello');
    expect(first).toEqual({ toolCalls: [{ id: 't1', name: 'get_order', args: { order_id: 'ORD-10001' } }], done: false });
    expect(fake.requests[0]).toMatchObject({
      model: 'gpt-test',
      messages: [{ role: 'system', content: 'system' }, { role: 'user', content: 'hello' }],
      tools: [{ type: 'function', function: { name: 'get_order', description: 'Get an order.', parameters: tools[0]!.inputSchema } }],
    });
    const second = await provider.continue([{ id: 't1', content: '{"status":"delivered"}', isError: false }]);
    expect(second).toEqual({ text: 'Done.', toolCalls: [], done: true });
    expect((fake.requests[1]!.messages as unknown[]).slice(-1)).toEqual([{ role: 'tool', tool_call_id: 't1', content: '{"status":"delivered"}' }]);
    expect(provider.usage()).toEqual({ input: 250, output: 30 });
  });

  it('passes unparseable arguments through as an error-shaped object', async () => {
    const fake = fakeFetch([
      { choices: [{ finish_reason: 'tool_calls', message: { role: 'assistant', content: null, tool_calls: [{ id: 't1', type: 'function', function: { name: 'get_order', arguments: '{oops' } }] } }] },
    ]);
    const provider = createOpenAIProvider('gpt-test', { apiKey: 'k', baseUrl: 'http://llm.test/v1', fetch: fake.fetch });
    expect((await provider.start('s', tools, 'u')).toolCalls[0]!.args).toEqual({ _unparseable_arguments: '{oops' });
  });
});
