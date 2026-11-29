import { describe, expect, it } from 'vitest';
import { FlagsmithAdmin, FlagsmithApiError } from './client';
import { FakeAdminApi } from './testing/fake-admin-api';

function admin(api: FakeAdminApi, apiUrl = 'http://flagsmith.test/api/v1/') {
  return new FlagsmithAdmin({ apiUrl, apiKey: 'k', fetch: api.fetch });
}

describe('FlagsmithAdmin', () => {
  it('sends Api-Key auth and JSON to the v1 API', async () => {
    const api = new FakeAdminApi();
    await admin(api).createMetric('env', {
      name: 'Task success',
      aggregation: 'occurrence',
      direction: 'up',
      definition: { version: 1, event: 'task_success' },
    });
    expect(api.calls[0]).toMatchObject({
      method: 'POST',
      path: '/api/v1/environments/env/experiment-metrics/',
      body: { name: 'Task success', aggregation: 'occurrence', direction: 'up', definition: { version: 1, event: 'task_success' } },
    });
    expect(api.calls[0]!.headers.authorization).toBe('Api-Key k');
    expect(api.calls[0]!.headers['content-type']).toBe('application/json');
  });

  it('accepts an API URL without a trailing slash and rejects one without /api/v1', () => {
    expect(new FlagsmithAdmin({ apiUrl: 'http://x/api/v1', apiKey: 'k' }).apiUrl).toBe('http://x/api/v1/');
    expect(() => new FlagsmithAdmin({ apiUrl: 'http://x/', apiKey: 'k' })).toThrow(/api\/v1/);
  });

  it('unwraps paginated and plain list responses', async () => {
    const api = new FakeAdminApi();
    const client = admin(api);
    await client.createMetric('env', { name: 'A', aggregation: 'count', direction: 'down', definition: { version: 1, event: 'a' } });
    expect((await client.listMetrics('env')).map((metric) => metric.name)).toEqual(['A']);
    expect(await client.listWarehouseConnections('env')).toEqual([]);
  });

  it('refreshResults reports throttling', async () => {
    const api = new FakeAdminApi();
    api.overrides.set('POST /api/v1/environments/env/experiments/7/results/refresh/', {
      status: 429,
      body: { detail: 'A refresh was requested recently. Try again later.' },
      headers: { 'retry-after': '120' },
    });
    expect(await admin(api).refreshResults('env', 7)).toEqual({ accepted: false, retryAfterSeconds: 120 });
    api.overrides.set('POST /api/v1/environments/env/experiments/7/results/refresh/', { status: 202, body: null });
    expect(await admin(api).refreshResults('env', 7)).toEqual({ accepted: true });
  });

  it('getResults returns null until results are computed', async () => {
    const api = new FakeAdminApi();
    api.overrides.set('GET /api/v1/environments/env/experiments/7/results/', { status: 200, body: { results: null } });
    expect(await admin(api).getResults('env', 7)).toBeNull();
  });

  it('patchFlag uses the __future__ base', async () => {
    const api = new FakeAdminApi();
    api.overrides.set('PATCH /api/__future__/environments/e/features/7/', {
      status: 200,
      body: { environment_default: { enabled: true, value: null, variants: [] }, segment_overrides: [] },
    });
    await admin(api).patchFlag('e', 7, { environment_default: { enabled: true } });
    expect(api.calls[0]).toMatchObject({ method: 'PATCH', path: '/api/__future__/environments/e/features/7/' });
  });

  it('raises FlagsmithApiError with status and body on failure', async () => {
    const api = new FakeAdminApi();
    api.overrides.set('POST /api/v1/environments/env/experiments/', {
      status: 409,
      body: { detail: 'An active experiment already exists for this feature.' },
    });
    const error = await admin(api)
      .createExperiment('env', {} as never)
      .catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(FlagsmithApiError);
    expect(error).toMatchObject({ status: 409, body: { detail: 'An active experiment already exists for this feature.' } });
    expect(String((error as Error).message)).toContain('An active experiment already exists');
  });
});
