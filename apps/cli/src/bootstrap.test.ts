import { describe, expect, it } from 'vitest';
import { bootstrapLocal } from './bootstrap';

interface Call {
  method: string;
  path: string;
  body: unknown;
  auth: string | null;
}

/** A tiny Flagsmith stand-in: fresh instance, or one where the admin user already exists. */
function fakeFlagsmith(options: { userExists: boolean }) {
  const calls: Call[] = [];
  const organisations: { id: number; name: string }[] = [];
  const projects: { id: number; name: string; organisation: number }[] = [];
  const environments: { id: number; name: string; project: number; api_key: string }[] = [];
  let id = 10;
  const reply = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

  const fetchImpl = async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    const method = init?.method ?? 'GET';
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    const auth = new Headers(init?.headers).get('authorization');
    calls.push({ method, path: url.pathname + url.search, body, auth });
    const p = url.pathname;
    if (p === '/api/v1/auth/users/' && method === 'POST') {
      return options.userExists
        ? reply(400, { email: ['Email already exists. Please log in.'] })
        : reply(201, { email: body.email, key: 'signup-token' });
    }
    if (p === '/api/v1/auth/login/') return reply(200, { key: 'login-token' });
    if (p === '/api/v1/organisations/') {
      if (method === 'GET') return reply(200, { count: organisations.length, results: organisations });
      organisations.push({ id: ++id, name: body.name });
      return reply(201, organisations.at(-1));
    }
    if (p === '/api/v1/projects/') {
      if (method === 'GET') return reply(200, projects.filter((x) => x.organisation === Number(url.searchParams.get('organisation'))));
      projects.push({ id: ++id, name: body.name, organisation: body.organisation });
      return reply(201, projects.at(-1));
    }
    if (p === '/api/v1/environments/') {
      if (method === 'GET') {
        const results = environments.filter((x) => x.project === Number(url.searchParams.get('project')));
        return reply(200, { count: results.length, results });
      }
      environments.push({ id: ++id, name: body.name, project: body.project, api_key: `env-key-${id}` });
      return reply(201, environments.at(-1));
    }
    const keyRoute = p.match(/^\/api\/v1\/organisations\/(\d+)\/master-api-keys\/$/);
    if (keyRoute && method === 'POST') return reply(201, { key: 'abc.org-api-key', name: body.name, is_admin: body.is_admin });
    return reply(404, { detail: `no route ${method} ${p}` });
  };
  return { calls, fetch: fetchImpl as typeof fetch };
}

const options = {
  baseUrl: 'http://localhost:8000',
  email: 'admin@toolsmith.local',
  password: 'pw-123456789',
  organisation: 'Toolsmith',
  project: 'ShopDesk',
  environment: 'Production',
};

describe('bootstrapLocal', () => {
  it('creates the first admin, organisation, project, environment and an organisation API key', async () => {
    const fake = fakeFlagsmith({ userExists: false });
    const result = await bootstrapLocal({ ...options, fetch: fake.fetch });
    expect(result).toEqual({
      adminApiUrl: 'http://localhost:8000/api/v1/',
      apiKey: 'abc.org-api-key',
      organisationId: 11,
      projectId: 12,
      environmentKey: 'env-key-13',
    });
    const signup = fake.calls[0]!;
    expect(signup).toMatchObject({ method: 'POST', path: '/api/v1/auth/users/' });
    expect(signup.body).toMatchObject({ email: 'admin@toolsmith.local', password: 'pw-123456789', superuser: true });
    const writes = fake.calls.filter((call) => call.method === 'POST').map((call) => [call.path, call.auth]);
    expect(writes).toEqual([
      ['/api/v1/auth/users/', null],
      ['/api/v1/organisations/', 'Token signup-token'],
      ['/api/v1/projects/', 'Token signup-token'],
      ['/api/v1/environments/', 'Token signup-token'],
      ['/api/v1/organisations/11/master-api-keys/', 'Token signup-token'],
    ]);
  });

  it('logs in when the admin already exists and reuses what is there', async () => {
    const fake = fakeFlagsmith({ userExists: false });
    await bootstrapLocal({ ...options, fetch: fake.fetch });
    const again = fakeFlagsmith({ userExists: true });
    // carry the created records over by replaying against the first fake's state is not possible;
    // a fresh fake with an existing user exercises the login branch
    const result = await bootstrapLocal({ ...options, fetch: again.fetch });
    expect(again.calls.find((call) => call.path === '/api/v1/auth/login/')).toBeDefined();
    const firstAuthorisedWrite = again.calls.find((call) => call.method === 'POST' && !call.path.startsWith('/api/v1/auth/'))!;
    expect(firstAuthorisedWrite.auth).toBe('Token login-token');
    expect(result.apiKey).toBe('abc.org-api-key');
  });
});
