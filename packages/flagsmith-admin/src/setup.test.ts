import { describe, expect, it } from 'vitest';
import { FlagsmithAdmin } from './client';
import { setupExperiment, type ExperimentSetupSpec } from './setup';
import { FakeAdminApi } from './testing/fake-admin-api';

const spec: ExperimentSetupSpec = {
  projectId: 1,
  environmentKey: 'env',
  flag: 'shopdesk_tool_copy',
  copies: { control: '{"version":1,"tools":{}}', variants: [{ key: 'guided', value: '{"version":1,"tools":{"a":{}}}' }] },
  experimentName: 'Guided tool copy',
  hypothesis: 'Guided copy raises task success without more calls or tokens.',
  metrics: [
    { name: 'Task success', event: 'task_success', aggregation: 'occurrence', direction: 'up', expected: 'increase' },
    { name: 'Tool errors', event: 'tool_error', aggregation: 'count', direction: 'down', expected: 'decrease' },
  ],
  rolloutPercentage: 100,
  selfHosted: true,
};

describe('setupExperiment', () => {
  it('creates everything on an empty project', async () => {
    const api = new FakeAdminApi();
    const admin = new FlagsmithAdmin({ apiUrl: 'http://flagsmith.test/api/v1/', apiKey: 'k', fetch: api.fetch });
    const state = await setupExperiment(admin, spec);

    const writes = api.posts().map((call) => `${call.method} ${call.path}`);
    expect(writes).toEqual([
      'POST /api/v1/environments/env/warehouse-connections/',
      'POST /api/v1/projects/1/features/',
      'POST /api/v1/projects/1/features/102/mv-options/',
      'POST /api/v1/environments/env/experiment-metrics/',
      'POST /api/v1/environments/env/experiment-metrics/',
      'POST /api/v1/environments/env/experiments/',
      'POST /api/v1/environments/env/experiments/106/start/',
    ]);
    const body = (index: number) => api.posts()[index]!.body;
    expect(body(0)).toEqual({ warehouse_type: 'postgres', config: { source: 'flagsmith_database' } });
    expect(body(1)).toEqual({
      name: 'shopdesk_tool_copy',
      type: 'MULTIVARIATE',
      initial_value: '{"version":1,"tools":{}}',
      default_enabled: true,
      description: 'Agent-facing MCP tool copy (Toolsmith copy bundle).',
    });
    expect(body(2)).toEqual({
      feature: 102,
      type: 'unicode',
      string_value: '{"version":1,"tools":{"a":{}}}',
      default_percentage_allocation: 0,
      key: 'guided',
    });
    expect(body(3)).toEqual({
      name: 'Task success',
      aggregation: 'occurrence',
      direction: 'up',
      definition: { version: 1, event: 'task_success' },
    });
    expect(body(5)).toEqual({
      feature: 102,
      name: 'Guided tool copy',
      hypothesis: 'Guided copy raises task success without more calls or tokens.',
      metrics: [
        { metric: 104, expected_direction: 'increase' },
        { metric: 105, expected_direction: 'decrease' },
      ],
      experiment_rollout: {
        enabled: true,
        rollout_percentage: 100,
        feature_state_value: { type: 'string', value: '{"version":1,"tools":{}}' },
        multivariate_feature_state_values: [{ multivariate_feature_option: 103, percentage_allocation: 50 }],
      },
    });
    expect(state).toEqual({
      apiUrl: 'http://flagsmith.test/api/v1/',
      projectId: 1,
      environmentKey: 'env',
      featureId: 102,
      flag: 'shopdesk_tool_copy',
      optionIds: { guided: 103 },
      metricIds: { 'Task success': 104, 'Tool errors': 105 },
      primaryMetric: 'Task success',
      experimentId: 106,
      warehouseConnectionId: 101,
    });
  });

  it('is idempotent', async () => {
    const api = new FakeAdminApi();
    const admin = new FlagsmithAdmin({ apiUrl: 'http://flagsmith.test/api/v1/', apiKey: 'k', fetch: api.fetch });
    const first = await setupExperiment(admin, spec);
    const writesAfterFirst = api.posts().length;
    const second = await setupExperiment(admin, spec);
    expect(api.posts()).toHaveLength(writesAfterFirst);
    expect(second).toEqual(first);
  });

  it('splits traffic evenly across control and every variant', async () => {
    const api = new FakeAdminApi();
    const admin = new FlagsmithAdmin({ apiUrl: 'http://flagsmith.test/api/v1/', apiKey: 'k', fetch: api.fetch });
    await setupExperiment(admin, {
      ...spec,
      copies: { control: 'c', variants: [{ key: 'guided', value: 'g' }, { key: 'concise', value: 'x' }] },
    });
    const create = api.posts().find((call) => call.path === '/api/v1/environments/env/experiments/')!;
    const rollout = (create.body as { experiment_rollout: { multivariate_feature_state_values: { percentage_allocation: number }[] } })
      .experiment_rollout;
    expect(rollout.multivariate_feature_state_values.map((value) => value.percentage_allocation)).toEqual([
      100 / 3,
      100 / 3,
    ]);
  });

  it('uses the managed warehouse on Flagsmith Cloud', async () => {
    const api = new FakeAdminApi();
    const admin = new FlagsmithAdmin({ apiUrl: 'https://api.flagsmith.com/api/v1/', apiKey: 'k', fetch: api.fetch });
    await setupExperiment(admin, { ...spec, selfHosted: false });
    expect(api.posts()[0]!.body).toEqual({ warehouse_type: 'flagsmith' });
  });
});
