import type { AddressInfo } from 'node:net';
import { FlagsmithAdmin, setupExperiment, ShipError, type ExperimentSetupSpec, type ShipReport } from '@toolsmith/flagsmith-admin';
import { FakeAdminApi } from '@toolsmith/flagsmith-admin/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { loadCopy } from '../domain/copy';
import { createShopdeskApp } from './app';
import { ExperimentService, type ExperimentLike } from './experiment';
import type { ExperimentView } from './types';

const spec: ExperimentSetupSpec = {
  projectId: 1,
  environmentKey: 'env',
  flag: 'shopdesk_tool_copy',
  copies: { control: 'CONTROL', variants: [{ key: 'guided', value: 'GUIDED' }] },
  experimentName: 'Guided tool copy',
  hypothesis: 'Guided copy wins.',
  metrics: [
    { name: 'Task success', event: 'task_success', aggregation: 'occurrence', direction: 'up', expected: 'increase' },
    { name: 'Tool errors', event: 'tool_error', aggregation: 'count', direction: 'down', expected: 'decrease' },
  ],
  rolloutPercentage: 100,
  selfHosted: true,
};

async function service(cacheMs = 60_000) {
  const api = new FakeAdminApi();
  const admin = new FlagsmithAdmin({ apiUrl: 'http://localhost:8000/api/v1/', apiKey: 'k', fetch: api.fetch });
  const state = await setupExperiment(admin, spec);
  api.results.set(state.experimentId, {
    as_of: '2026-11-27T10:00:00Z',
    last_error_at: null,
    refresh_requested_at: null,
    is_final: false,
    payload: {
      srm_p_value: 0.5,
      metrics: [
        {
          metric_id: state.metricIds['Task success'],
          variants: { control: { n: 120, sum: 60, sum_squares: 60 }, guided: { n: 118, sum: 90, sum_squares: 90 } },
          inference: { guided: { lift: 0.5, ci_low: 0.2, ci_high: 0.8, chance_to_win: 0.99 } },
          conversions_timeseries: null,
        },
      ],
    },
  });
  return { api, state, experiment: new ExperimentService(admin, state, { dashboardUrl: 'http://localhost:8000', cacheMs }) };
}

describe('ExperimentService', () => {
  it('view interprets Flagsmith results and plans a ship for every variant', async () => {
    const { experiment, state } = await service();
    const view = await experiment.view();
    expect(view).toMatchObject({
      id: state.experimentId,
      name: 'Guided tool copy',
      status: 'running',
      flag: 'shopdesk_tool_copy',
      dashboardLink: `http://localhost:8000/project/1/environment/env/experiments/${state.experimentId}`,
      variants: ['control', 'guided'],
    });
    expect(view.results.recommendation).toEqual({ variant: 'guided', chanceToWin: 0.99 });
    expect(view.results.metrics[0]!.name).toBe('Task success');
    expect(view.shipPlans.guided!.map((step) => step.call.split(' ')[0])).toEqual(['POST', 'PATCH', 'POST', 'PATCH']);
  });

  it('experiment view is cached', async () => {
    const { experiment, api } = await service();
    await experiment.view();
    const callsAfterFirst = api.calls.length;
    await experiment.view();
    expect(api.calls).toHaveLength(callsAfterFirst);
  });

  it('refresh surfaces throttling', async () => {
    const { experiment, api, state } = await service();
    api.overrides.set(`POST /api/v1/environments/env/experiments/${state.experimentId}/results/refresh/`, {
      status: 429,
      body: { detail: 'Request was throttled. Expected available in 120 seconds.' },
    });
    expect(await experiment.refresh()).toEqual({ accepted: false, retryAfterSeconds: 120 });
    expect(await experiment.refresh()).toEqual({ accepted: true });
  });

  it('auto-refresh asks Flagsmith to recompute while the experiment runs, and stops when told', async () => {
    const { experiment, api, state } = await service(0);
    const refreshes = () =>
      api.calls.filter((call) => call.path === `/api/v1/environments/env/experiments/${state.experimentId}/results/refresh/`).length;
    const stop = experiment.autoRefresh(30);
    await new Promise((resolve) => setTimeout(resolve, 100));
    stop();
    const counted = refreshes();
    expect(counted).toBeGreaterThanOrEqual(2);
    await new Promise((resolve) => setTimeout(resolve, 80));
    expect(refreshes()).toBe(counted);
  });

  it('auto-refresh skips completed experiments', async () => {
    const { experiment, api, state } = await service(0);
    await experiment.ship('guided');
    const before = api.calls.length;
    const stop = experiment.autoRefresh(20);
    await new Promise((resolve) => setTimeout(resolve, 80));
    stop();
    expect(api.calls.slice(before).some((call) => call.path.endsWith('/results/refresh/'))).toBe(false);
    expect(state.experimentId).toBeGreaterThan(0);
  });

  it('ship runs the approved sequence and clears the cache', async () => {
    const { experiment } = await service();
    expect((await experiment.view()).status).toBe('running');
    const report = await experiment.ship('guided');
    expect(report.steps.every((step) => step.ok)).toBe(true);
    expect((await experiment.view()).status).toBe('completed');
  });
});

const servers: { close: () => void }[] = [];
afterEach(() => {
  for (const server of servers.splice(0)) server.close();
});

async function appWith(experiment?: ExperimentLike) {
  const app = createShopdeskApp({
    flagsmith: null,
    flag: 'shopdesk_tool_copy',
    copies: { control: loadCopy('control') },
    ...(experiment === undefined ? {} : { experiment }),
  });
  const server = app.app.listen(0);
  await new Promise<void>((resolve) => server.once('listening', () => resolve()));
  servers.push({ close: () => { void app.close(); server.close(); } });
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

const post = (url: string, body: unknown) =>
  fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

function fakeService(ship: (variant: string) => Promise<ShipReport>): ExperimentLike & { shipped: string[] } {
  const shipped: string[] = [];
  return {
    shipped,
    view: async () => ({ id: 1, name: 'x', status: 'running' }) as unknown as ExperimentView,
    refresh: async () => ({ accepted: false, retryAfterSeconds: 120 }),
    ship: async (variant) => {
      shipped.push(variant);
      return ship(variant);
    },
  };
}

describe('experiment routes', () => {
  it('ship requires confirm: true', async () => {
    const experiment = fakeService(async (variant) => ({ variant, steps: [] }));
    const base = await appWith(experiment);
    expect((await post(`${base}/api/experiment/ship`, { variant: 'guided' })).status).toBe(400);
    expect((await post(`${base}/api/experiment/ship`, { variant: 'guided', confirm: 'yes' })).status).toBe(400);
    expect(experiment.shipped).toEqual([]);
    const approved = await post(`${base}/api/experiment/ship`, { variant: 'guided', confirm: true });
    expect(approved.status).toBe(200);
    expect(await approved.json()).toEqual({ variant: 'guided', steps: [] });
    expect(experiment.shipped).toEqual(['guided']);
  });

  it('maps ship errors to 409 and 400', async () => {
    const completed = await appWith(fakeService(async () => { throw new ShipError('completed', 'Experiment 1 is already completed'); }));
    expect((await post(`${completed}/api/experiment/ship`, { variant: 'guided', confirm: true })).status).toBe(409);
    const unknown = await appWith(fakeService(async () => { throw new ShipError('unknown_variant', 'Unknown variant "x"'); }));
    const response = await post(`${unknown}/api/experiment/ship`, { variant: 'x', confirm: true });
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: 'Unknown variant "x"' });
  });

  it('refresh passes Flagsmith throttling through', async () => {
    const base = await appWith(fakeService(async (variant) => ({ variant, steps: [] })));
    expect(await (await post(`${base}/api/experiment/refresh`, {})).json()).toEqual({ accepted: false, retryAfterSeconds: 120 });
  });

  it('returns 404 when no experiment is configured', async () => {
    const base = await appWith();
    expect((await fetch(`${base}/api/experiment`)).status).toBe(404);
    expect((await post(`${base}/api/experiment/ship`, { variant: 'guided', confirm: true })).status).toBe(404);
  });

  it('returns 502 when Flagsmith cannot be reached', async () => {
    const base = await appWith({
      view: async () => { throw new Error('connect ECONNREFUSED 127.0.0.1:8000'); },
      refresh: async () => ({ accepted: true }),
      ship: async (variant) => ({ variant, steps: [] }),
    });
    const response = await fetch(`${base}/api/experiment`);
    expect(response.status).toBe(502);
    expect(await response.json()).toMatchObject({ error: 'connect ECONNREFUSED 127.0.0.1:8000' });
  });
});
