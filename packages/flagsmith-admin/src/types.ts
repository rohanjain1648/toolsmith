/**
 * Shapes of the Flagsmith Admin / Experimentation API (beta) as served by
 * api/experimentation/serializers.py and features/* in the open-source repo.
 */

export interface Project {
  id: number;
  name: string;
  organisation: number;
}

export interface Environment {
  id: number;
  name: string;
  api_key: string;
  project: number;
  use_v2_feature_versioning?: boolean;
}

export interface WarehouseConnection {
  id: number;
  warehouse_type: string;
  status: string;
  status_detail?: string | null;
  name: string;
  config: unknown;
  created_at?: string;
  total_events_received: number | null;
  unique_events_count?: number | null;
  last_event_received_at?: string | null;
}

export interface Feature {
  id: number;
  name: string;
  type: string;
  description?: string | null;
  project?: number;
}

export interface MvOption {
  id: number;
  uuid?: string;
  key: string | null;
  type: string;
  string_value: string | null;
  integer_value: number | null;
  boolean_value: boolean | null;
  default_percentage_allocation: number;
  feature?: number;
}

export type MetricAggregation = 'occurrence' | 'count' | 'sum' | 'mean';
export type MetricDirection = 'up' | 'down' | 'informational';
export type ExpectedDirection = 'increase' | 'decrease' | 'not_increase' | 'not_decrease';
export type ExperimentStatus = 'created' | 'running' | 'paused' | 'completed';

export interface Metric {
  id: number;
  name: string;
  description?: string;
  aggregation: MetricAggregation;
  direction: MetricDirection;
  definition: { version: 1; event: string };
}

export interface ExperimentMetricLink {
  id: number;
  metric: number;
  metric_name: string;
  aggregation: MetricAggregation;
  direction: MetricDirection;
  expected_direction: ExpectedDirection;
}

export interface FlagValue {
  type: 'string' | 'integer' | 'boolean';
  value: string;
}

export interface RolloutSpecBody {
  enabled: boolean;
  rollout_percentage: number;
  feature_state_value: FlagValue;
  multivariate_feature_state_values: { multivariate_feature_option: number; percentage_allocation: number }[];
  audience?: { match: 'any' | 'all'; segment_ids: number[] };
}

export interface Experiment {
  id: number;
  /** a feature id on create; an object on list, retrieve and status transitions */
  feature: number | { id: number; name: string; type?: string; multivariate_options?: MvOption[] };
  name: string;
  hypothesis: string;
  status: ExperimentStatus;
  metrics?: ExperimentMetricLink[];
  experiment_rollout?: RolloutSpecBody | null;
  created_at?: string;
  updated_at?: string;
  started_at: string | null;
  ended_at: string | null;
}

export interface CreateExperimentBody {
  feature: number;
  name: string;
  hypothesis: string;
  metrics: { metric: number; expected_direction: ExpectedDirection }[];
  experiment_rollout: RolloutSpecBody;
}

export interface VariantStatsPayload {
  n: number;
  sum: number;
  sum_squares: number;
}

export interface InferencePayload {
  lift: number;
  ci_low: number;
  ci_high: number;
  chance_to_win: number;
}

export interface MetricResultPayload {
  metric_id: number;
  variants: Record<string, VariantStatsPayload>;
  inference: Record<string, InferencePayload | null>;
  conversions_timeseries: unknown;
}

export interface ResultsPayload {
  srm_p_value: number | null;
  metrics: MetricResultPayload[];
  exposures_timeseries?: unknown;
}

export interface ExperimentResults {
  as_of: string | null;
  last_error_at: string | null;
  refresh_requested_at: string | null;
  payload: ResultsPayload | null;
  is_final: boolean;
}

export interface FlagStateView {
  enabled: boolean;
  value: FlagValue | null;
  variants: { id: number; weight: number }[];
}

export interface FlagView {
  environment_default: FlagStateView;
  segment_overrides: (FlagStateView & { segment: { id: number }; priority: number })[];
}

export interface FlagUpdateBody {
  environment_default?: Partial<FlagStateView>;
  segment_overrides?: (Partial<FlagStateView> & { segment: { id: number }; priority?: number })[];
}

export interface Paginated<T> {
  count: number;
  next: string | null;
  previous: string | null;
  results: T[];
}
