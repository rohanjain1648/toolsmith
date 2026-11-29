import type {
  CreateExperimentBody,
  Environment,
  Experiment,
  ExperimentResults,
  Feature,
  FlagUpdateBody,
  FlagView,
  Metric,
  MetricAggregation,
  MetricDirection,
  MvOption,
  Paginated,
  Project,
  RolloutSpecBody,
  WarehouseConnection,
} from './types';

export class FlagsmithApiError extends Error {
  constructor(
    readonly status: number,
    readonly body: unknown,
    readonly method: string,
    readonly path: string,
    readonly retryAfterSeconds?: number,
  ) {
    super(`Flagsmith API ${method} ${path} failed with ${status}: ${summarise(body)}`);
    this.name = 'FlagsmithApiError';
  }
}

export interface FlagsmithAdminOptions {
  /** the Admin API base, ending in /api/v1/ — e.g. http://localhost:8000/api/v1/ or https://api.flagsmith.com/api/v1/ */
  apiUrl: string;
  /** an Organisation API key */
  apiKey: string;
  fetch?: typeof fetch;
}

function summarise(body: unknown): string {
  if (body === null || body === undefined) return 'no body';
  if (typeof body === 'string') return body.slice(0, 300);
  if (typeof body === 'object' && 'detail' in body) return String((body as { detail: unknown }).detail);
  return JSON.stringify(body).slice(0, 300);
}

function listOf<T>(data: T[] | Paginated<T>): T[] {
  return Array.isArray(data) ? data : data.results;
}

function retryAfter(response: Response, body: unknown): number | undefined {
  const fromHeader = Number(response.headers.get('retry-after'));
  if (Number.isFinite(fromHeader) && fromHeader > 0) return Math.ceil(fromHeader);
  const detail = typeof body === 'object' && body !== null && 'detail' in body ? String(body.detail) : '';
  const match = /(\d+(?:\.\d+)?) seconds?/.exec(detail);
  return match ? Math.ceil(Number(match[1])) : undefined;
}

/** Every Admin / Experimentation API call Toolsmith makes lives here. */
export class FlagsmithAdmin {
  readonly apiUrl: string;
  readonly futureUrl: string;
  private readonly apiKey: string;
  private readonly fetchImpl: typeof fetch;

  constructor(options: FlagsmithAdminOptions) {
    this.apiUrl = options.apiUrl.endsWith('/') ? options.apiUrl : `${options.apiUrl}/`;
    if (!/\/api\/v1\/$/.test(this.apiUrl)) {
      throw new Error(`Flagsmith Admin API URL must end with /api/v1/ (got ${options.apiUrl})`);
    }
    this.futureUrl = this.apiUrl.replace(/\/api\/v1\/$/, '/api/__future__/');
    this.apiKey = options.apiKey;
    this.fetchImpl = options.fetch ?? fetch;
  }

  async request<T>(method: string, path: string, body?: unknown, base: string = this.apiUrl): Promise<T> {
    const url = new URL(path.replace(/^\//, ''), base);
    const response = await this.fetchImpl(url, {
      method,
      headers: {
        Authorization: `Api-Key ${this.apiKey}`,
        Accept: 'application/json',
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const text = await response.text();
    let data: unknown = null;
    if (text !== '') {
      try {
        data = JSON.parse(text);
      } catch {
        data = text;
      }
    }
    if (!response.ok) {
      throw new FlagsmithApiError(response.status, data, method, url.pathname, retryAfter(response, data));
    }
    return data as T;
  }

  // --- organisation structure -------------------------------------------------

  async listProjects(): Promise<Project[]> {
    return listOf(await this.request<Project[] | Paginated<Project>>('GET', 'projects/'));
  }

  async listEnvironments(projectId: number): Promise<Environment[]> {
    return listOf(await this.request<Environment[] | Paginated<Environment>>('GET', `environments/?project=${projectId}`));
  }

  // --- warehouse ---------------------------------------------------------------

  async listWarehouseConnections(environmentKey: string): Promise<WarehouseConnection[]> {
    return listOf(
      await this.request<WarehouseConnection[] | Paginated<WarehouseConnection>>(
        'GET',
        `environments/${environmentKey}/warehouse-connections/`,
      ),
    );
  }

  createWarehouseConnection(
    environmentKey: string,
    body: { warehouse_type: string; config?: Record<string, unknown> },
  ): Promise<WarehouseConnection> {
    return this.request('POST', `environments/${environmentKey}/warehouse-connections/`, body);
  }

  // --- features and variants -----------------------------------------------

  async listFeatures(projectId: number, search?: string): Promise<Feature[]> {
    const query = search === undefined ? '' : `&search=${encodeURIComponent(search)}`;
    return listOf(await this.request<Feature[] | Paginated<Feature>>('GET', `projects/${projectId}/features/?page_size=100${query}`));
  }

  createFeature(
    projectId: number,
    body: { name: string; type: 'MULTIVARIATE' | 'STANDARD'; initial_value: string; default_enabled: boolean; description?: string },
  ): Promise<Feature> {
    return this.request('POST', `projects/${projectId}/features/`, body);
  }

  async listMvOptions(projectId: number, featureId: number): Promise<MvOption[]> {
    return listOf(await this.request<MvOption[] | Paginated<MvOption>>('GET', `projects/${projectId}/features/${featureId}/mv-options/`));
  }

  createMvOption(
    projectId: number,
    featureId: number,
    body: { feature: number; type: 'unicode'; string_value: string; default_percentage_allocation: number; key: string },
  ): Promise<MvOption> {
    return this.request('POST', `projects/${projectId}/features/${featureId}/mv-options/`, body);
  }

  updateMvOption(projectId: number, featureId: number, optionId: number, body: Partial<MvOption>): Promise<MvOption> {
    return this.request('PATCH', `projects/${projectId}/features/${featureId}/mv-options/${optionId}/`, body);
  }

  // --- flag state ----------------------------------------------------------------

  /** What a flag serves in an environment (experimental endpoint). */
  getFlag(environmentKey: string, featureId: number): Promise<FlagView> {
    return this.request('GET', `environments/${environmentKey}/features/${featureId}/`, undefined, this.futureUrl);
  }

  /** Update the parts of what a flag serves that are given (experimental endpoint). */
  patchFlag(environmentKey: string, featureId: number, body: FlagUpdateBody): Promise<FlagView> {
    return this.request('PATCH', `environments/${environmentKey}/features/${featureId}/`, body, this.futureUrl);
  }

  // --- experimentation (beta) --------------------------------------------------

  async listMetrics(environmentKey: string): Promise<Metric[]> {
    return listOf(await this.request<Metric[] | Paginated<Metric>>('GET', `environments/${environmentKey}/experiment-metrics/?page_size=100`));
  }

  createMetric(
    environmentKey: string,
    body: {
      name: string;
      description?: string;
      aggregation: MetricAggregation;
      direction: MetricDirection;
      definition: { version: 1; event: string };
    },
  ): Promise<Metric> {
    return this.request('POST', `environments/${environmentKey}/experiment-metrics/`, body);
  }

  async listExperiments(environmentKey: string): Promise<Experiment[]> {
    return listOf(await this.request<Experiment[] | Paginated<Experiment>>('GET', `environments/${environmentKey}/experiments/?page_size=100`));
  }

  getExperiment(environmentKey: string, experimentId: number): Promise<Experiment> {
    return this.request('GET', `environments/${environmentKey}/experiments/${experimentId}/`);
  }

  createExperiment(environmentKey: string, body: CreateExperimentBody): Promise<Experiment> {
    return this.request('POST', `environments/${environmentKey}/experiments/`, body);
  }

  startExperiment(environmentKey: string, experimentId: number): Promise<Experiment> {
    return this.request('POST', `environments/${environmentKey}/experiments/${experimentId}/start/`);
  }

  pauseExperiment(environmentKey: string, experimentId: number): Promise<Experiment> {
    return this.request('POST', `environments/${environmentKey}/experiments/${experimentId}/pause/`);
  }

  completeExperiment(environmentKey: string, experimentId: number): Promise<Experiment> {
    return this.request('POST', `environments/${environmentKey}/experiments/${experimentId}/complete/`);
  }

  patchRollout(environmentKey: string, experimentId: number, body: RolloutSpecBody): Promise<Experiment> {
    return this.request('PATCH', `environments/${environmentKey}/experiments/${experimentId}/rollout/`, body);
  }

  /** Ask Flagsmith to recompute results; it allows one refresh per 5 minutes. */
  async refreshResults(
    environmentKey: string,
    experimentId: number,
  ): Promise<{ accepted: true } | { accepted: false; retryAfterSeconds: number }> {
    try {
      await this.request('POST', `environments/${environmentKey}/experiments/${experimentId}/results/refresh/`);
      return { accepted: true };
    } catch (error) {
      if (error instanceof FlagsmithApiError && error.status === 429) {
        return { accepted: false, retryAfterSeconds: error.retryAfterSeconds ?? 300 };
      }
      throw error;
    }
  }

  async getResults(environmentKey: string, experimentId: number): Promise<ExperimentResults | null> {
    const data = await this.request<{ results: ExperimentResults | null }>(
      'GET',
      `environments/${environmentKey}/experiments/${experimentId}/results/`,
    );
    return data.results;
  }
}
