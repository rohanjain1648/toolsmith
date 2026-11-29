/**
 * Wire types shared by the ShopDesk server and the Mission Control dashboard.
 * Type-only imports keep this file safe to import from browser code.
 */
import type { ResultsView, ShipReport, ShipStep } from '@toolsmith/flagsmith-admin';
import type { CopyBundle, Outcome } from '@toolsmith/mcp';
import type { Inference } from '@toolsmith/stats';
import type { Verdict } from '../tasks/verify';

export type { CopyBundle, Inference, Outcome, ResultsView, ShipReport, ShipStep, Verdict };

/** The Flagsmith experiment, as the dashboard shows it (official results). */
export interface ExperimentView {
  id: number;
  name: string;
  status: string;
  hypothesis: string;
  flag: string;
  dashboardLink: string;
  /** control first, then every variant key */
  variants: string[];
  results: ResultsView;
  /** the exact API calls a ship would make, per variant */
  shipPlans: Record<string, ShipStep[]>;
  startedAt: string | null;
  endedAt: string | null;
  fetchedAt: number;
}

export interface RefreshOutcome {
  accepted: boolean;
  retryAfterSeconds?: number;
}

/** The four Flagsmith experiment metrics, by event name. */
export type MetricKey = 'task_success' | 'tool_error' | 'tool_call' | 'agent_tokens';

export interface VariantSummary {
  variant: string;
  /** identities served this variant */
  sessions: number;
  /** identities whose run was reported complete */
  completed: number;
  /** identities that completed their task correctly */
  successes: number;
  toolCalls: number;
  toolErrors: number;
  tokens: number;
  /** successes per identity served — the same rate Flagsmith's occurrence metric uses */
  successRate: number | null;
  errorsPerSession: number | null;
  callsPerSession: number | null;
  tokensPerSession: number | null;
  /** live estimate vs control, computed with Flagsmith's maths; null below the sample floors */
  live: Record<MetricKey, Inference | null>;
}

export interface CallView {
  tool: string;
  outcome: Outcome;
  message?: string;
  at: number;
}

export interface SessionView {
  identity: string;
  runId?: string;
  variant: string;
  inExperiment?: boolean;
  model?: string;
  client?: string;
  taskId?: string;
  taskTitle?: string;
  calls: CallView[];
  verdict?: Verdict;
  tokens?: number;
  turns?: number;
  error?: string;
  startedAt: number;
  endedAt?: number;
}

export interface FailureMode {
  variant: string;
  tool: string;
  outcome: Outcome;
  /** the error message with ids, quoted values and numbers masked so similar errors group */
  message: string;
  count: number;
}

export interface LiveSnapshot {
  flag: string;
  variants: VariantSummary[];
  /** newest first, at most 60 */
  sessions: SessionView[];
  failureModes: FailureMode[];
  copies: Record<string, CopyBundle>;
  warnings: string[];
  totals: { sessions: number; completed: number };
}

export type StreamMessage = { type: 'snapshot'; data: LiveSnapshot } | { type: 'session'; data: SessionView };

export interface CompletionRequest {
  taskId: string;
  seed: number;
  model?: string;
  provider?: string;
  tokens?: { input: number; output: number };
  turns?: number;
  error?: string;
}

export interface CompletionResponse {
  identity: string;
  variant: string;
  verdict: Verdict;
}
