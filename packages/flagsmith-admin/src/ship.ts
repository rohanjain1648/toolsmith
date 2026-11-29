import type { FlagsmithAdmin } from './client';
import { CONTROL_VARIANT } from './results';
import type { SetupState } from './setup';
import type { ExperimentStatus } from './types';

export interface ShipStep {
  call: string;
  purpose: string;
  ok?: boolean;
  detail?: string;
}

export interface ShipReport {
  variant: string;
  steps: ShipStep[];
}

export type ShipErrorCode = 'completed' | 'unknown_variant' | 'no_rollout' | 'step_failed';

/** Why a ship could not run; `report` shows which steps ran before a failure. */
export class ShipError extends Error {
  constructor(
    readonly code: ShipErrorCode,
    message: string,
    readonly report?: ShipReport,
  ) {
    super(message);
    this.name = 'ShipError';
  }
}

/**
 * The calls a ship makes, in order. Settled against Flagsmith 2.290.0: an
 * experiment's rollout is a system segment override that can only be changed
 * through the experiment and only before it completes, so the winner is rolled
 * out first (while paused, so no identity is exposed twice), then the
 * experiment is completed, then the flag's own value becomes the winner.
 */
export function planShip(
  ids: Pick<SetupState, 'experimentId' | 'featureId' | 'environmentKey'>,
  variant: string,
  status: ExperimentStatus,
): ShipStep[] {
  const experiment = `/api/v1/environments/${ids.environmentKey}/experiments/${ids.experimentId}`;
  return [
    ...(status === 'running' ? [{ call: `POST ${experiment}/pause/`, purpose: 'Stop enrolling identities, so nobody is exposed to two variants.' }] : []),
    { call: `PATCH ${experiment}/rollout/`, purpose: `Serve "${variant}" to every identity in the experiment's rollout.` },
    { call: `POST ${experiment}/complete/`, purpose: 'Freeze the results as final and unlock the flag.' },
    {
      call: `PATCH /api/__future__/environments/${ids.environmentKey}/features/${ids.featureId}/`,
      purpose: `Make "${variant}" the flag's own value for everyone else, with every variant weight at 0.`,
    },
  ];
}

/** Complete the experiment and serve `variantKey`'s copy to every identity. Needs explicit approval upstream. */
export async function shipWinner(admin: FlagsmithAdmin, state: SetupState, variantKey: string): Promise<ShipReport> {
  const env = state.environmentKey;
  const experiment = await admin.getExperiment(env, state.experimentId);
  if (experiment.status === 'completed') {
    throw new ShipError(
      'completed',
      `Experiment ${experiment.id} is already completed, and Flagsmith no longer lets its rollout change. Ship before completing it.`,
    );
  }
  const rollout = experiment.experiment_rollout;
  if (rollout === undefined || rollout === null) {
    throw new ShipError('no_rollout', `Experiment ${experiment.id} has no rollout to ship.`);
  }

  const options = await admin.listMvOptions(state.projectId, state.featureId);
  const winner = variantKey === CONTROL_VARIANT ? undefined : options.find((option) => option.key === variantKey);
  if (variantKey !== CONTROL_VARIANT && winner === undefined) {
    const known = [CONTROL_VARIANT, ...options.map((option) => option.key ?? `#${option.id}`)].join(', ');
    throw new ShipError('unknown_variant', `Unknown variant "${variantKey}"; this flag has ${known}.`);
  }
  const value = winner === undefined ? rollout.feature_state_value.value : (winner.string_value ?? '');

  const steps = planShip(state, variantKey, experiment.status);
  const run = async (index: number, action: () => Promise<unknown>) => {
    const step = steps[index]!;
    try {
      await action();
      step.ok = true;
    } catch (error) {
      step.ok = false;
      step.detail = error instanceof Error ? error.message : String(error);
      throw new ShipError('step_failed', `Ship stopped at "${step.call}": ${step.detail}`, { variant: variantKey, steps });
    }
  };

  let index = 0;
  if (experiment.status === 'running') await run(index++, () => admin.pauseExperiment(env, experiment.id));
  await run(index++, () =>
    admin.patchRollout(env, experiment.id, {
      enabled: true,
      rollout_percentage: rollout.rollout_percentage,
      feature_state_value: rollout.feature_state_value,
      multivariate_feature_state_values: options.map((option) => ({
        multivariate_feature_option: option.id,
        percentage_allocation: option.id === winner?.id ? 100 : 0,
      })),
    }),
  );
  await run(index++, () => admin.completeExperiment(env, experiment.id));
  await run(index++, () =>
    admin.patchFlag(env, state.featureId, {
      environment_default: {
        enabled: true,
        value: { type: 'string', value },
        variants: options.map((option) => ({ id: option.id, weight: 0 })),
      },
    }),
  );
  return { variant: variantKey, steps };
}
