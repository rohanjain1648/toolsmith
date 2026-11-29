import {
  CONTROL_VARIANT,
  interpretResults,
  planShip,
  shipWinner,
  type FlagsmithAdmin,
  type SetupState,
  type ShipReport,
} from '@toolsmith/flagsmith-admin';
import type { ExperimentView, RefreshOutcome } from './types';

/** What the dashboard routes need from the Flagsmith experiment. */
export interface ExperimentLike {
  view(): Promise<ExperimentView>;
  refresh(): Promise<RefreshOutcome>;
  ship(variant: string): Promise<ShipReport>;
}

export interface ExperimentServiceOptions {
  /** where people open Flagsmith: http://localhost:8000 or https://app.flagsmith.com */
  dashboardUrl: string;
  /** how long a fetched view is reused (default 15 s) */
  cacheMs?: number;
}

/** The running experiment as Flagsmith reports it: the source of truth for results. */
export class ExperimentService implements ExperimentLike {
  private cached: { at: number; view: ExperimentView } | undefined;

  constructor(
    private readonly admin: FlagsmithAdmin,
    private readonly state: SetupState,
    private readonly options: ExperimentServiceOptions,
  ) {}

  async view(): Promise<ExperimentView> {
    const now = Date.now();
    if (this.cached !== undefined && now - this.cached.at < (this.options.cacheMs ?? 15_000)) return this.cached.view;

    const { environmentKey, experimentId } = this.state;
    const [experiment, results] = await Promise.all([
      this.admin.getExperiment(environmentKey, experimentId),
      this.admin.getResults(environmentKey, experimentId),
    ]);
    const variants = [CONTROL_VARIANT, ...Object.keys(this.state.optionIds)];
    const view: ExperimentView = {
      id: experiment.id,
      name: experiment.name,
      status: experiment.status,
      hypothesis: experiment.hypothesis,
      flag: this.state.flag,
      dashboardLink: `${this.options.dashboardUrl.replace(/\/+$/, '')}/project/${this.state.projectId}/environment/${environmentKey}/experiments/${experimentId}`,
      variants,
      results: interpretResults(results, experiment.metrics ?? [], this.state.metricIds[this.state.primaryMetric] ?? -1),
      shipPlans: Object.fromEntries(variants.map((variant) => [variant, planShip(this.state, variant, experiment.status)])),
      startedAt: experiment.started_at,
      endedAt: experiment.ended_at,
      fetchedAt: now,
    };
    this.cached = { at: now, view };
    return view;
  }

  async refresh(): Promise<RefreshOutcome> {
    const outcome = await this.admin.refreshResults(this.state.environmentKey, this.state.experimentId);
    this.cached = undefined;
    return outcome.accepted ? { accepted: true } : { accepted: false, retryAfterSeconds: outcome.retryAfterSeconds };
  }

  /**
   * Keep Flagsmith's official results current without anyone clicking Refresh:
   * every `intervalMs` (Flagsmith allows one refresh per 5 minutes) ask it to
   * recompute while the experiment is running. Returns a function that stops.
   */
  autoRefresh(intervalMs: number, onError: (error: unknown) => void = () => {}): () => void {
    let stopped = false;
    let busy = false;
    const tick = async () => {
      if (busy || stopped) return;
      busy = true;
      try {
        const view = await this.view();
        if (!stopped && view.status === 'running') await this.refresh();
      } catch (error) {
        onError(error);
      } finally {
        busy = false;
      }
    };
    const timer = setInterval(() => void tick(), intervalMs);
    timer.unref?.();
    void tick();
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }

  async ship(variant: string): Promise<ShipReport> {
    try {
      return await shipWinner(this.admin, this.state, variant);
    } finally {
      this.cached = undefined;
    }
  }
}
