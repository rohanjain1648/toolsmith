import { describe, expect, it } from 'vitest';
import { FlagsmithAdmin } from './client';
import { setupExperiment, type ExperimentSetupSpec } from './setup';
import { planShip, shipWinner } from './ship';
import { FakeAdminApi } from './testing/fake-admin-api';

const spec: ExperimentSetupSpec = {
  projectId: 1,
  environmentKey: 'env',
  flag: 'shopdesk_tool_copy',
  copies: { control: 'CONTROL-COPY', variants: [{ key: 'guided', value: 'GUIDED-COPY' }] },
  experimentName: 'Guided tool copy',
  hypothesis: 'Guided copy wins.',
  metrics: [{ name: 'Task success', event: 'task_success', aggregation: 'occurrence', direction: 'up', expected: 'increase' }],
  rolloutPercentage: 100,
  selfHosted: true,
};

async function runningExperiment() {
  const api = new FakeAdminApi();
  const admin = new FlagsmithAdmin({ apiUrl: 'http://flagsmith.test/api/v1/', apiKey: 'k', fetch: api.fetch });
  const state = await setupExperiment(admin, spec);
  const before = api.posts().length;
  return { api, admin, state, writesSinceSetup: () => api.posts().slice(before) };
}

describe('shipWinner', () => {
  it('runs the verified sequence: pause, rollout to the winner, complete, environment default', async () => {
    const { admin, state, writesSinceSetup } = await runningExperiment();
    const report = await shipWinner(admin, state, 'guided');

    const writes = writesSinceSetup();
    expect(writes.map((call) => `${call.method} ${call.path}`)).toEqual([
      'POST /api/v1/environments/env/experiments/105/pause/',
      'PATCH /api/v1/environments/env/experiments/105/rollout/',
      'POST /api/v1/environments/env/experiments/105/complete/',
      'PATCH /api/__future__/environments/env/features/102/',
    ]);
    expect(writes[1]!.body).toEqual({
      enabled: true,
      rollout_percentage: 100,
      feature_state_value: { type: 'string', value: 'CONTROL-COPY' },
      multivariate_feature_state_values: [{ multivariate_feature_option: 103, percentage_allocation: 100 }],
    });
    expect(writes[3]!.body).toEqual({
      environment_default: { enabled: true, value: { type: 'string', value: 'GUIDED-COPY' }, variants: [{ id: 103, weight: 0 }] },
    });
    expect(report.variant).toBe('guided');
    expect(report.steps.map((step) => step.ok)).toEqual([true, true, true, true]);
  });

  it('shipping control gives every variant zero weight and serves the control copy', async () => {
    const { admin, state, writesSinceSetup } = await runningExperiment();
    await shipWinner(admin, state, 'control');
    const writes = writesSinceSetup();
    expect((writes[1]!.body as { multivariate_feature_state_values: unknown }).multivariate_feature_state_values).toEqual([
      { multivariate_feature_option: 103, percentage_allocation: 0 },
    ]);
    expect(writes[3]!.body).toEqual({
      environment_default: { enabled: true, value: { type: 'string', value: 'CONTROL-COPY' }, variants: [{ id: 103, weight: 0 }] },
    });
  });

  it('skips the pause when the experiment is already paused', async () => {
    const { admin, state, writesSinceSetup } = await runningExperiment();
    await admin.pauseExperiment(state.environmentKey, state.experimentId);
    await shipWinner(admin, state, 'guided');
    expect(writesSinceSetup().map((call) => call.path.split('/').at(-2))).toEqual(['pause', 'rollout', 'complete', '102']);
  });

  it('rejects an unknown variant before changing anything', async () => {
    const { admin, state, writesSinceSetup } = await runningExperiment();
    await expect(shipWinner(admin, state, 'concise')).rejects.toThrow(/Unknown variant "concise"/);
    expect(writesSinceSetup()).toEqual([]);
  });

  it('refuses a completed experiment, whose rollout can no longer change', async () => {
    const { admin, state } = await runningExperiment();
    await admin.completeExperiment(state.environmentKey, state.experimentId);
    await expect(shipWinner(admin, state, 'guided')).rejects.toThrow(/already completed/);
  });
});

describe('planShip', () => {
  it('describes each call the ship will make, in order', () => {
    const steps = planShip({ experimentId: 9, featureId: 4, environmentKey: 'env' }, 'guided', 'running');
    expect(steps.map((step) => step.call)).toEqual([
      'POST /api/v1/environments/env/experiments/9/pause/',
      'PATCH /api/v1/environments/env/experiments/9/rollout/',
      'POST /api/v1/environments/env/experiments/9/complete/',
      'PATCH /api/__future__/environments/env/features/4/',
    ]);
    expect(planShip({ experimentId: 9, featureId: 4, environmentKey: 'env' }, 'guided', 'paused')).toHaveLength(3);
  });
});
