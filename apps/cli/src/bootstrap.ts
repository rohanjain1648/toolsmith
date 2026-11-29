export interface BootstrapOptions {
  /** the self-hosted Flagsmith origin, e.g. http://localhost:8000 */
  baseUrl: string;
  email: string;
  password: string;
  organisation: string;
  project: string;
  environment: string;
  fetch?: typeof fetch;
}

export interface BootstrapResult {
  adminApiUrl: string;
  /** a new Organisation API key (Flagsmith only shows it once) */
  apiKey: string;
  organisationId: number;
  projectId: number;
  environmentKey: string;
}

interface Reply {
  status: number;
  ok: boolean;
  data: unknown;
}

type Named = { id: number; name: string };

function listOf<T>(data: unknown): T[] {
  if (Array.isArray(data)) return data as T[];
  if (typeof data === 'object' && data !== null && Array.isArray((data as { results?: unknown }).results)) {
    return (data as { results: T[] }).results;
  }
  return [];
}

/**
 * Prepare a fresh self-hosted Flagsmith for Toolsmith without touching the UI:
 * the first admin user (or a login if it exists), an organisation, a project,
 * an environment and an Organisation API key. Re-running reuses everything by
 * name except the API key, which is always new.
 */
export async function bootstrapLocal(options: BootstrapOptions): Promise<BootstrapResult> {
  const fetchImpl = options.fetch ?? fetch;
  const api = `${options.baseUrl.replace(/\/+$/, '')}/api/v1/`;

  async function call(method: string, path: string, body?: unknown, token?: string): Promise<Reply> {
    const response = await fetchImpl(new URL(path, api), {
      method,
      headers: {
        Accept: 'application/json',
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        ...(token === undefined ? {} : { Authorization: `Token ${token}` }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const text = await response.text();
    let data: unknown = null;
    try {
      data = text === '' ? null : JSON.parse(text);
    } catch {
      data = text;
    }
    return { status: response.status, ok: response.ok, data };
  }

  function expectOk<T>(reply: Reply, what: string): T {
    if (!reply.ok) throw new Error(`Could not ${what} (HTTP ${reply.status}): ${JSON.stringify(reply.data)}`);
    return reply.data as T;
  }

  const credentials = { email: options.email, password: options.password };
  const signup = await call('POST', 'auth/users/', {
    ...credentials,
    first_name: 'Toolsmith',
    last_name: 'Admin',
    superuser: true,
  });
  let token = signup.ok ? (signup.data as { key?: string }).key : undefined;
  if (token === undefined) {
    const login = await call('POST', 'auth/login/', credentials);
    token = (login.data as { key?: string } | null)?.key;
    if (!login.ok || token === undefined) {
      throw new Error(
        `Could not sign up or log in as ${options.email}: ${JSON.stringify(signup.data)} / ${JSON.stringify(login.data)}`,
      );
    }
  }

  const organisation =
    listOf<Named>((await call('GET', 'organisations/', undefined, token)).data).find((o) => o.name === options.organisation) ??
    expectOk<Named>(await call('POST', 'organisations/', { name: options.organisation }, token), 'create the organisation');

  const project =
    listOf<Named>((await call('GET', `projects/?organisation=${organisation.id}`, undefined, token)).data).find(
      (p) => p.name === options.project,
    ) ??
    expectOk<Named>(
      await call('POST', 'projects/', { name: options.project, organisation: organisation.id }, token),
      'create the project',
    );

  const environment =
    listOf<Named & { api_key: string }>((await call('GET', `environments/?project=${project.id}`, undefined, token)).data).find(
      (e) => e.name === options.environment,
    ) ??
    expectOk<Named & { api_key: string }>(
      await call('POST', 'environments/', { name: options.environment, project: project.id }, token),
      'create the environment',
    );

  const apiKey = expectOk<{ key: string }>(
    await call('POST', `organisations/${organisation.id}/master-api-keys/`, { name: 'toolsmith-cli', is_admin: true }, token),
    'create an Organisation API key',
  );

  return {
    adminApiUrl: api,
    apiKey: apiKey.key,
    organisationId: organisation.id,
    projectId: project.id,
    environmentKey: environment.api_key,
  };
}
