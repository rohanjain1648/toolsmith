import type { FlagsmithAdmin } from './client';
import type { Experiment, ExpectedDirection, MetricAggregation, MetricDirection, MvOption } from './types';

export interface ExperimentSetupSpec {
  projectId: number;
  environmentKey: string;
  /** the multivariate flag whose value is the copy */
  flag: string;
  copies: { control: string; variants: { key: string; value: string }[] };
  experimentName: string;
  hypothesis: string;
  /** the first metric is the primary metric */
  metrics: {
    name: string;
    event: string;
    aggregation: MetricAggregation;
    direction: MetricDirection;
    expected: ExpectedDirection;
    description?: string;
  }[];
  /** share of identities enrolled, 0–100 */
  rolloutPercentage: number;
  /** self-hosted stores events in the Flagsmith database; Cloud uses the managed warehouse */
  selfHosted: boolean;
}

export interface SetupState {
  apiUrl: string;
  projectId: number;
  environmentKey: string;
  featureId: number;
  flag: string;
  optionIds: Record<string, number>;
  metricIds: Record<string, number>;
  primaryMetric: string;
  experimentId: number;
  warehouseConnectionId: number;
}

const FEATURE_DESCRIPTION = 'Agent-facing MCP tool copy (Toolsmith copy bundle).';

const featureIdOf = (experiment: Experiment) =>
  typeof experiment.feature === 'number' ? experiment.feature : experiment.feature.id;

/**
 * Make sure the warehouse, the copy flag and its variants, the metrics and a
 * running experiment exist. Safe to run again: existing pieces are reused, and
 * copy is only rewritten while no experiment is locking the flag.
 */
export async function setupExperiment(admin: FlagsmithAdmin, spec: ExperimentSetupSpec): Promise<SetupState> {
  if (spec.metrics.length === 0) throw new Error('setupExperiment needs at least one metric (the first is primary).');
  const env = spec.environmentKey;

  // 1. warehouse
  const connections = await admin.listWarehouseConnections(env);
  const warehouse =
    connections[0] ??
    (await admin.createWarehouseConnection(
      env,
      spec.selfHosted ? { warehouse_type: 'postgres', config: { source: 'flagsmith_database' } } : { warehouse_type: 'flagsmith' },
    ));

  // 2. the copy flag
  const existingFeature = (await admin.listFeatures(spec.projectId, spec.flag)).find((feature) => feature.name === spec.flag);
  if (existingFeature !== undefined && existingFeature.type !== 'MULTIVARIATE') {
    throw new Error(`Flag "${spec.flag}" exists but is ${existingFeature.type}, not MULTIVARIATE.`);
  }
  const feature =
    existingFeature ??
    (await admin.createFeature(spec.projectId, {
      name: spec.flag,
      type: 'MULTIVARIATE',
      initial_value: spec.copies.control,
      default_enabled: true,
      description: FEATURE_DESCRIPTION,
    }));

  const active = (await admin.listExperiments(env)).find(
    (experiment) => featureIdOf(experiment) === feature.id && experiment.status !== 'completed',
  );
  const locked = active !== undefined && active.status !== 'created';
  const lockedError = (what: string) =>
    new Error(`${what} differs from Flagsmith but experiment ${active?.id} is ${active?.status}; complete it before changing copy.`);

  // 3. variants (keyed, so exposures are attributed by key)
  const options = await admin.listMvOptions(spec.projectId, feature.id);
  const optionIds: Record<string, number> = {};
  for (const variant of spec.copies.variants) {
    const existing: MvOption | undefined = options.find((option) => option.key === variant.key);
    if (existing === undefined) {
      if (locked) throw lockedError(`Variant "${variant.key}"`);
      const created = await admin.createMvOption(spec.projectId, feature.id, {
        feature: feature.id,
        type: 'unicode',
        string_value: variant.value,
        default_percentage_allocation: 0,
        key: variant.key,
      });
      optionIds[variant.key] = created.id;
      continue;
    }
    if (existing.string_value !== variant.value) {
      if (locked) throw lockedError(`Variant "${variant.key}"`);
      await admin.updateMvOption(spec.projectId, feature.id, existing.id, { string_value: variant.value });
    }
    optionIds[variant.key] = existing.id;
  }

  // 4. the control copy is the flag's own value
  if (existingFeature !== undefined) {
    const served = await admin.getFlag(env, feature.id);
    if (served.environment_default.value?.value !== spec.copies.control) {
      if (locked) throw lockedError('Control copy');
      await admin.patchFlag(env, feature.id, {
        environment_default: { value: { type: 'string', value: spec.copies.control } },
      });
    }
  }

  // 5. metrics (environment-scoped, reusable, matched by name)
  const metrics = await admin.listMetrics(env);
  const metricIds: Record<string, number> = {};
  for (const metric of spec.metrics) {
    const existing = metrics.find((candidate) => candidate.name === metric.name);
    metricIds[metric.name] =
      existing?.id ??
      (
        await admin.createMetric(env, {
          name: metric.name,
          ...(metric.description === undefined ? {} : { description: metric.description }),
          aggregation: metric.aggregation,
          direction: metric.direction,
          definition: { version: 1, event: metric.event },
        })
      ).id;
  }

  // 6. the experiment: 100/(variants+1) each, control takes the remainder
  let experiment = active;
  if (experiment === undefined) {
    const share = 100 / (spec.copies.variants.length + 1);
    experiment = await admin.createExperiment(env, {
      feature: feature.id,
      name: spec.experimentName,
      hypothesis: spec.hypothesis,
      metrics: spec.metrics.map((metric) => ({ metric: metricIds[metric.name]!, expected_direction: metric.expected })),
      experiment_rollout: {
        enabled: true,
        rollout_percentage: spec.rolloutPercentage,
        feature_state_value: { type: 'string', value: spec.copies.control },
        multivariate_feature_state_values: spec.copies.variants.map((variant) => ({
          multivariate_feature_option: optionIds[variant.key]!,
          percentage_allocation: share,
        })),
      },
    });
  }
  if (experiment.status === 'created') await admin.startExperiment(env, experiment.id);

  return {
    apiUrl: admin.apiUrl,
    projectId: spec.projectId,
    environmentKey: env,
    featureId: feature.id,
    flag: spec.flag,
    optionIds,
    metricIds,
    primaryMetric: spec.metrics[0]!.name,
    experimentId: experiment.id,
    warehouseConnectionId: warehouse.id,
  };
}
