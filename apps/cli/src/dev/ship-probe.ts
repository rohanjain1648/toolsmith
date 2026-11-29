/**
 * Development probe (not part of the product): proves the SDK → events →
 * experiment pipeline on a throwaway flag and settles which API writes make
 * every identity receive the winner after an experiment ends.
 *
 *   npx tsx apps/cli/src/dev/ship-probe.ts <step>
 *   steps: expose | complete | env-default | override
 */
import { Flagsmith } from '@flagsmith/nodejs';
import { FlagsmithAdmin, readState, setupExperiment, writeState, type SetupState } from '@toolsmith/flagsmith-admin';
import { loadEnv } from '../config';

const env = loadEnv();
const admin = new FlagsmithAdmin({ apiUrl: env.FLAGSMITH_ADMIN_API_URL!, apiKey: env.FLAGSMITH_ADMIN_KEY! });
const environmentKey = env.FLAGSMITH_ENVIRONMENT_KEY!;
const STATE = '.toolsmith/ship-probe.json';
const FLAG = 'toolsmith_ship_probe';

function sdk() {
  return new Flagsmith({
    environmentKey,
    apiUrl: env.FLAGSMITH_API_URL!,
    enableEvents: true,
    eventProcessorConfig: { eventsApiUrl: env.FLAGSMITH_EVENTS_URL!, flushInterval: 0 },
  });
}

async function evaluate(identities: string[]): Promise<Record<string, number>> {
  const client = sdk();
  const seen: Record<string, number> = {};
  for (const identity of identities) {
    const flag = await client.getExperimentFlag(FLAG, identity);
    const label = `${String(flag.value)}${'variant' in flag && flag.variant ? `/${flag.variant}` : ''}${'experiment' in flag && flag.experiment?.inExperiment ? '/enrolled' : ''}`;
    seen[label] = (seen[label] ?? 0) + 1;
    client.trackEvent('probe_event', { identifier: identity });
  }
  await client.close();
  return seen;
}

const ids = (prefix: string, n: number) => Array.from({ length: n }, (_, i) => `${prefix}-${i + 1}`);

async function main(step: string) {
  if (step === 'expose') {
    const state = await setupExperiment(admin, {
      projectId: Number(env.FLAGSMITH_PROJECT_ID),
      environmentKey,
      flag: FLAG,
      copies: { control: 'A', variants: [{ key: 'b', value: 'B' }] },
      experimentName: 'Ship probe (throwaway)',
      hypothesis: 'Probe only.',
      metrics: [{ name: 'Probe events', event: 'probe_event', aggregation: 'occurrence', direction: 'informational', expected: 'increase' }],
      rolloutPercentage: 100,
      selfHosted: true,
    });
    writeState(STATE, state);
    console.log('experiment', state.experimentId, 'option ids', state.optionIds);
    console.log('20 identities →', await evaluate(ids('probe', 20)));
    const [warehouse] = await admin.listWarehouseConnections(environmentKey);
    console.log('warehouse events received:', warehouse?.total_events_received, 'last:', warehouse?.last_event_received_at);
    return;
  }

  const state = readState(STATE) as SetupState;
  const optionB = state.optionIds.b!;
  if (step === 'check') {
    console.log('status', (await admin.getExperiment(environmentKey, state.experimentId)).status);
  } else if (step === 'complete') {
    const done = await admin.completeExperiment(environmentKey, state.experimentId);
    console.log('status', done.status);
  } else if (step === 'pause') {
    const paused = await admin.pauseExperiment(environmentKey, state.experimentId);
    console.log('status', paused.status);
  } else if (step === 'rollout') {
    const detail = await admin.getExperiment(environmentKey, state.experimentId);
    const rollout = detail.experiment_rollout!;
    const updated = await admin.patchRollout(environmentKey, state.experimentId, {
      enabled: true,
      rollout_percentage: rollout.rollout_percentage,
      feature_state_value: rollout.feature_state_value,
      multivariate_feature_state_values: [{ multivariate_feature_option: optionB, percentage_allocation: 100 }],
    });
    console.log('status', updated.status);
  } else if (step === 'env-default') {
    const flag = await admin.patchFlag(environmentKey, state.featureId, {
      environment_default: { enabled: true, value: { type: 'string', value: 'B' }, variants: [{ id: optionB, weight: 0 }] },
    });
    console.log('flag now', JSON.stringify(flag));
  } else if (step === 'override') {
    // Kept to document the finding: Flagsmith answers 409 system_segment_modification here.
    const environment = await admin.request<{ id: number }>('GET', `environments/${environmentKey}/`);
    const page = await admin.request<{ results: Record<string, unknown>[] } | Record<string, unknown>[]>(
      'GET',
      `features/featurestates/?environment=${environment.id}&feature=${state.featureId}`,
    );
    const states = Array.isArray(page) ? page : page.results;
    console.log('feature states', JSON.stringify(states.map((s) => ({ id: s.id, segment: s.feature_segment, value: s.feature_state_value, mv: s.multivariate_feature_state_values }))));
    for (const record of states.filter((s) => s.feature_segment !== null)) {
      const mv = record.multivariate_feature_state_values as Record<string, unknown>[];
      const updated = await admin.request<Record<string, unknown>>('PATCH', `features/featurestates/${String(record.id)}/`, {
        feature: state.featureId,
        environment: environment.id,
        feature_segment: record.feature_segment,
        enabled: true,
        feature_state_value: { type: 'unicode', string_value: 'B', integer_value: null, boolean_value: null },
        multivariate_feature_state_values: mv.map((value) => ({ ...value, percentage_allocation: 0 })),
      });
      console.log('override updated', JSON.stringify({ id: updated.id, value: updated.feature_state_value, mv: updated.multivariate_feature_state_values }));
    }
  }
  console.log('old 10 →', await evaluate(ids('probe', 10)));
  console.log(`new 20 (${step}) →`, await evaluate(ids(`fresh-${step}`, 20)));
}

main(process.argv[2] ?? 'expose').catch((error) => {
  console.error(error);
  process.exit(1);
});
