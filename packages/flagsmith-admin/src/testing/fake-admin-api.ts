/**
 * An in-memory stand-in for the slice of the Flagsmith Admin API that
 * setupExperiment and shipWinner use. Test-only: shapes mirror the real
 * serializers (api/experimentation/serializers.py, features/*) so the client is
 * exercised against realistic payloads.
 */
export interface RecordedCall {
  method: string;
  path: string;
  body: unknown;
  headers: Record<string, string>;
}

interface Store {
  warehouses: Record<string, unknown>[];
  features: Record<string, unknown>[];
  options: Record<string, unknown>[];
  metrics: Record<string, unknown>[];
  experiments: Record<string, unknown>[];
  /** what each flag serves (the __future__ flag view), by feature id */
  flags: Map<number, { environment_default: Record<string, unknown>; segment_overrides: Record<string, unknown>[] }>;
}

export class FakeAdminApi {
  readonly calls: RecordedCall[] = [];
  readonly store: Store = { warehouses: [], features: [], options: [], metrics: [], experiments: [], flags: new Map() };
  private nextId = 100;
  /** responses forced for a "METHOD path" key, consumed once */
  readonly overrides = new Map<string, { status: number; body: unknown; headers?: Record<string, string> }>();
  /** computed results served by GET …/experiments/{id}/results/, by experiment id */
  readonly results = new Map<number, unknown>();

  fetch = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = new URL(String(input));
    const method = (init?.method ?? 'GET').toUpperCase();
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    const headers = Object.fromEntries(new Headers(init?.headers).entries());
    const path = url.pathname + url.search;
    this.calls.push({ method, path, body, headers });

    const forced = this.overrides.get(`${method} ${url.pathname}`);
    if (forced) {
      this.overrides.delete(`${method} ${url.pathname}`);
      return json(forced.status, forced.body, forced.headers);
    }
    return this.route(method, url, body);
  };

  posts(): RecordedCall[] {
    return this.calls.filter((call) => call.method !== 'GET');
  }

  private id(): number {
    this.nextId += 1;
    return this.nextId;
  }

  private route(method: string, url: URL, body: Record<string, unknown> | undefined): Response {
    const p = url.pathname;
    let m: RegExpMatchArray | null;

    if ((m = p.match(/^\/api\/v1\/environments\/([^/]+)\/warehouse-connections\/$/))) {
      if (method === 'GET') return json(200, this.store.warehouses);
      const record = { id: this.id(), status: 'created', name: 'Flagsmith database - Production', total_events_received: null, ...body };
      this.store.warehouses.push(record);
      return json(201, record);
    }
    if ((m = p.match(/^\/api\/v1\/projects\/(\d+)\/features\/$/))) {
      if (method === 'GET') {
        const search = url.searchParams.get('search') ?? '';
        return json(200, page(this.store.features.filter((f) => String(f.name).includes(search))));
      }
      const record = { id: this.id(), project: Number(m[1]), multivariate_options: [], ...body };
      this.store.features.push(record);
      this.store.flags.set(record.id, {
        environment_default: {
          enabled: Boolean(body?.default_enabled),
          value: { type: 'string', value: String(body?.initial_value ?? '') },
          variants: [],
        },
        segment_overrides: [],
      });
      return json(201, record);
    }
    if ((m = p.match(/^\/api\/__future__\/environments\/([^/]+)\/features\/(\d+)\/$/))) {
      const flag = this.store.flags.get(Number(m[2]));
      if (flag === undefined) return json(404, { detail: 'Not found.' });
      if (method === 'PATCH') {
        const change = (body?.environment_default ?? {}) as Record<string, unknown>;
        Object.assign(flag.environment_default, change);
      }
      return json(200, flag);
    }
    if ((m = p.match(/^\/api\/v1\/projects\/(\d+)\/features\/(\d+)\/mv-options\/(\d+)\/$/))) {
      const option = this.store.options.find((o) => o.id === Number(m![3]))!;
      Object.assign(option, body);
      return json(200, option);
    }
    if ((m = p.match(/^\/api\/v1\/projects\/(\d+)\/features\/(\d+)\/mv-options\/$/))) {
      const featureId = Number(m[2]);
      if (method === 'GET') return json(200, page(this.store.options.filter((o) => o.feature === featureId)));
      const record = { id: this.id(), uuid: `uuid-${this.nextId}`, integer_value: null, boolean_value: null, ...body };
      this.store.options.push(record);
      return json(201, record);
    }
    if ((m = p.match(/^\/api\/v1\/environments\/([^/]+)\/experiment-metrics\/$/))) {
      if (method === 'GET') return json(200, page(this.store.metrics));
      const record = { id: this.id(), description: '', experiments: [], ...body };
      this.store.metrics.push(record);
      return json(201, record);
    }
    if ((m = p.match(/^\/api\/v1\/environments\/([^/]+)\/experiments\/(\d+)\/results\/refresh\/$/))) {
      return json(202, null);
    }
    if ((m = p.match(/^\/api\/v1\/environments\/([^/]+)\/experiments\/(\d+)\/results\/$/))) {
      return json(200, { results: this.results.get(Number(m[2])) ?? null });
    }
    if ((m = p.match(/^\/api\/v1\/environments\/([^/]+)\/experiments\/(\d+)\/rollout\/$/))) {
      const experiment = this.store.experiments.find((e) => e.id === Number(m![2]))!;
      if (experiment.status === 'completed') {
        return json(400, ['Cannot change the rollout of a completed experiment.']);
      }
      experiment.experiment_rollout = body;
      return json(200, this.listShape(experiment));
    }
    if ((m = p.match(/^\/api\/v1\/environments\/([^/]+)\/experiments\/(\d+)\/(start|complete|pause)\/$/))) {
      const experiment = this.store.experiments.find((e) => e.id === Number(m![2]))!;
      experiment.status = m[3] === 'start' ? 'running' : m[3] === 'complete' ? 'completed' : 'paused';
      return json(200, this.listShape(experiment));
    }
    if ((m = p.match(/^\/api\/v1\/environments\/([^/]+)\/experiments\/(\d+)\/$/))) {
      const experiment = this.store.experiments.find((e) => e.id === Number(m![2]))!;
      return json(200, this.listShape(experiment));
    }
    if ((m = p.match(/^\/api\/v1\/environments\/([^/]+)\/experiments\/$/))) {
      if (method === 'GET') return json(200, { ...page(this.store.experiments.map((e) => this.listShape(e))), status_counts: {} });
      const record = { id: this.id(), status: 'created', started_at: null, ended_at: null, ...body };
      this.store.experiments.push(record);
      const { experiment_rollout: _rollout, metrics: _metrics, ...visible } = record as Record<string, unknown>;
      return json(201, visible);
    }
    return json(404, { detail: `fake has no route for ${method} ${p}` });
  }

  private listShape(experiment: Record<string, unknown>): Record<string, unknown> {
    const feature = this.store.features.find((f) => f.id === experiment.feature);
    const metrics = ((experiment.metrics as { metric: number; expected_direction: string }[] | undefined) ?? []).map(
      (link, index) => {
        const metric = this.store.metrics.find((candidate) => candidate.id === link.metric)!;
        return {
          id: 900 + index,
          metric: link.metric,
          metric_name: metric.name,
          aggregation: metric.aggregation,
          direction: metric.direction,
          expected_direction: link.expected_direction,
        };
      },
    );
    return {
      ...experiment,
      feature: { id: feature?.id, name: feature?.name, type: 'MULTIVARIATE', initial_value: feature?.initial_value, multivariate_options: [] },
      metrics,
    };
  }
}

function page<T>(results: T[]) {
  return { count: results.length, next: null, previous: null, results };
}

function json(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(status === 204 ? null : JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
}
