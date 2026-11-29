import { randomUUID } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { isInitializeRequest } from '@modelcontextprotocol/sdk/types.js';
import {
  describeZodError,
  Toolsmith,
  type CopyBundle,
  type FlagsmithLike,
  type ToolsmithEvent,
  type Traits,
} from '@toolsmith/mcp';
import { ShipError } from '@toolsmith/flagsmith-admin';
import express, { type Express, type Request, type Response } from 'express';
import { z } from 'zod';
import { createShopdeskTools, type ShopdeskContext } from '../domain/tools';
import { createTask, verifyTask, type TaskInstance } from '../tasks';
import { StreamHub } from './events';
import type { ExperimentLike } from './experiment';
import { collectFailureModes, summariseVariants } from './live-stats';
import { PENDING_VARIANT, SessionRegistry, type AgentState } from './registry';
import type { CompletionResponse, LiveSnapshot, SessionView } from './types';

export const SHOPDESK_VERSION = '0.1.0';
export const TASK_SUCCESS_EVENT = 'task_success';
export const AGENT_TOKENS_EVENT = 'agent_tokens';

const AGENT_ID = /^[A-Za-z0-9._:@-]{1,128}$/;
const AGENT_MODEL = /^[A-Za-z0-9._:@/+-]{1,128}$/;
const MAX_CALLS_PER_SESSION = 500;
const MAX_WARNINGS = 20;
const SNAPSHOT_SESSIONS = 60;

const CompletionSchema = z.strictObject({
  taskId: z.string().min(1),
  seed: z.number().int(),
  model: z.string().max(128).optional(),
  provider: z.string().max(64).optional(),
  tokens: z.strictObject({ input: z.number().int().nonnegative(), output: z.number().int().nonnegative() }).optional(),
  turns: z.number().int().nonnegative().optional(),
  error: z.string().max(2000).optional(),
});

export interface ShopdeskAppOptions {
  flagsmith: FlagsmithLike | null;
  /** the multivariate flag that holds the copy bundles */
  flag: string;
  /** copy variants shown in the dashboard's diff view */
  copies: Record<string, CopyBundle>;
  /** JSONL file completed sessions are appended to and replayed from; omit to keep nothing */
  logPath?: string;
  flagTimeoutMs?: number;
  /** static files served at / (the built dashboard) */
  publicDir?: string;
  logger?: { warn(message: string): void };
  /** the Flagsmith experiment behind /api/experiment; omitted when no Admin API key is configured */
  experiment?: ExperimentLike;
}

const NO_EXPERIMENT = 'No experiment configured: run "npm run toolsmith -- setup" and set FLAGSMITH_ADMIN_KEY.';
const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

export interface ShopdeskApp {
  app: Express;
  snapshot(): LiveSnapshot;
  close(): Promise<void>;
}

function header(request: Request, name: string, pattern: RegExp): string | undefined {
  const value = request.header(name)?.trim();
  return value !== undefined && pattern.test(value) ? value : undefined;
}

function jsonRpcError(message: string) {
  return { jsonrpc: '2.0', error: { code: -32000, message }, id: null };
}

export function createShopdeskApp(options: ShopdeskAppOptions): ShopdeskApp {
  const logger = options.logger ?? console;
  const registry = new SessionRegistry();
  const transports = new Map<string, StreamableHTTPServerTransport>();
  const warnings = new Set<string>();
  const hub = new StreamHub(() => snapshot());

  const toolsmith = new Toolsmith<ShopdeskContext>({
    flagsmith: options.flagsmith,
    flag: options.flag,
    tools: createShopdeskTools(),
    observer: onToolsmithEvent,
    logger,
    ...(options.flagTimeoutMs === undefined ? {} : { flagTimeoutMs: options.flagTimeoutMs }),
  });

  if (options.logPath !== undefined) replayLog(options.logPath);

  function onToolsmithEvent(event: ToolsmithEvent): void {
    const state = registry.get(event.identity);
    if (state === undefined) return;
    if (event.type === 'session.copy') {
      state.view.variant = event.variant;
      state.view.inExperiment = event.inExperiment;
      const client = event.traits.client_name;
      if (typeof client === 'string') state.view.client = client;
      registry.captureResolved(state);
      for (const warning of event.warnings) if (warnings.size < MAX_WARNINGS) warnings.add(warning);
    } else {
      state.view.calls.push({
        tool: event.tool,
        outcome: event.outcome,
        ...(event.message === undefined ? {} : { message: event.message }),
        at: event.at,
      });
      if (state.view.calls.length > MAX_CALLS_PER_SESSION) state.view.calls.shift();
    }
    hub.publish({ type: 'session', data: state.view });
  }

  function snapshot(): LiveSnapshot {
    const all = registry.views();
    const served = all.filter((view) => view.variant !== PENDING_VARIANT);
    return {
      flag: options.flag,
      variants: summariseVariants(served),
      sessions: [...all].sort((a, b) => b.startedAt - a.startedAt).slice(0, SNAPSHOT_SESSIONS),
      failureModes: collectFailureModes(served),
      copies: options.copies,
      warnings: [...warnings],
      totals: { sessions: served.length, completed: served.filter((view) => view.verdict !== undefined).length },
    };
  }

  function replayLog(path: string): void {
    mkdirSync(dirname(path), { recursive: true });
    if (!existsSync(path)) return;
    for (const line of readFileSync(path, 'utf8').split('\n')) {
      if (line.trim() === '') continue;
      try {
        registry.restore(JSON.parse(line) as SessionView);
      } catch {
        logger.warn(`[shopdesk] skipped an unreadable line in ${path}`);
      }
    }
  }

  function persist(view: SessionView): void {
    if (options.logPath === undefined) return;
    try {
      appendFileSync(options.logPath, `${JSON.stringify(view)}\n`);
    } catch (error) {
      logger.warn(`[shopdesk] could not append to ${options.logPath}: ${String(error)}`);
    }
  }

  async function openSession(request: Request): Promise<StreamableHTTPServerTransport> {
    const sessionId = randomUUID();
    const agentId = header(request, 'x-agent-id', AGENT_ID);
    const model = header(request, 'x-agent-model', AGENT_MODEL);
    const identity = agentId ?? sessionId;
    const state = registry.ensure(identity, {
      ...(agentId === undefined ? {} : { runId: agentId }),
      ...(model === undefined ? {} : { model }),
    });
    const traits: Traits = model === undefined ? {} : { agent_model: model };

    const server = toolsmith.createServer(
      { name: 'shopdesk', version: SHOPDESK_VERSION },
      {
        identity,
        traits,
        context: { store: state.store },
        ...(state.resolved === undefined ? {} : { resolved: state.resolved }),
      },
    );
    state.servers.add(server);

    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: () => sessionId,
      enableJsonResponse: true,
      onsessioninitialized: (id) => {
        transports.set(id, transport);
      },
    });
    transport.onclose = () => {
      transports.delete(sessionId);
    };
    await server.connect(transport);
    return transport;
  }

  function complete(state: AgentState, body: z.infer<typeof CompletionSchema>, task: TaskInstance): CompletionResponse {
    const verdict = verifyTask(task, state.store.mutations);
    const tokens = body.tokens === undefined ? undefined : body.tokens.input + body.tokens.output;

    if (options.flagsmith !== null) {
      try {
        if (verdict.pass) options.flagsmith.trackEvent(TASK_SUCCESS_EVENT, { identifier: state.identity });
        if (tokens !== undefined) options.flagsmith.trackEvent(AGENT_TOKENS_EVENT, { identifier: state.identity, value: tokens });
      } catch (error) {
        logger.warn(`[shopdesk] could not record completion events: ${String(error)}`);
      }
    }

    Object.assign(state.view, {
      taskId: task.templateId,
      taskTitle: task.title,
      verdict,
      endedAt: Date.now(),
      ...(tokens === undefined ? {} : { tokens }),
      ...(body.turns === undefined ? {} : { turns: body.turns }),
      ...(body.error === undefined ? {} : { error: body.error }),
      ...(state.view.model === undefined && body.model !== undefined ? { model: body.model } : {}),
    });
    state.completion = { identity: state.identity, variant: state.view.variant, verdict };
    persist(state.view);
    hub.publish({ type: 'session', data: state.view });
    return state.completion;
  }

  const app = express();
  app.disable('x-powered-by');

  app.post('/mcp', express.json({ limit: '4mb' }), async (request: Request, response: Response) => {
    const sessionId = request.header('mcp-session-id');
    const existing = sessionId === undefined ? undefined : transports.get(sessionId);
    if (existing !== undefined) {
      await existing.handleRequest(request, response, request.body);
      return;
    }
    if (sessionId !== undefined) {
      response.status(404).json(jsonRpcError('Session not found'));
      return;
    }
    if (!isInitializeRequest(request.body)) {
      response.status(400).json(jsonRpcError('Bad Request: start a session with an initialize request'));
      return;
    }
    const transport = await openSession(request);
    await transport.handleRequest(request, response, request.body);
  });

  const sessionRequest = async (request: Request, response: Response) => {
    const transport = transports.get(request.header('mcp-session-id') ?? '');
    if (transport === undefined) {
      response.status(404).json(jsonRpcError('Session not found'));
      return;
    }
    await transport.handleRequest(request, response);
  };
  app.get('/mcp', sessionRequest);
  app.delete('/mcp', sessionRequest);

  app.post('/api/runs/:runId/complete', express.json(), (request: Request, response: Response) => {
    const state = registry.get(String(request.params.runId));
    if (state === undefined) {
      response.status(404).json({ error: `Unknown run ${String(request.params.runId)}` });
      return;
    }
    if (state.completion !== undefined) {
      response.json(state.completion);
      return;
    }
    const parsed = CompletionSchema.safeParse(request.body);
    if (!parsed.success) {
      response.status(400).json({ error: describeZodError(parsed.error) });
      return;
    }
    let task: TaskInstance;
    try {
      task = createTask(parsed.data.taskId, parsed.data.seed);
    } catch (error) {
      response.status(400).json({ error: error instanceof Error ? error.message : String(error) });
      return;
    }
    response.json(complete(state, parsed.data, task));
  });

  app.get('/api/snapshot', (_request, response) => {
    response.json(snapshot());
  });
  app.get('/api/stream', (_request, response) => {
    hub.attach(response);
  });
  app.get('/api/health', (_request, response) => {
    response.json({ ok: true, flagsmith: options.flagsmith !== null, experiment: options.experiment !== undefined });
  });

  app.get('/api/experiment', async (_request: Request, response: Response) => {
    if (options.experiment === undefined) {
      response.status(404).json({ error: NO_EXPERIMENT });
      return;
    }
    try {
      response.json(await options.experiment.view());
    } catch (error) {
      response.status(502).json({ error: messageOf(error) });
    }
  });

  app.post('/api/experiment/refresh', async (_request: Request, response: Response) => {
    if (options.experiment === undefined) {
      response.status(404).json({ error: NO_EXPERIMENT });
      return;
    }
    try {
      response.json(await options.experiment.refresh());
    } catch (error) {
      response.status(502).json({ error: messageOf(error) });
    }
  });

  app.post('/api/experiment/ship', express.json(), async (request: Request, response: Response) => {
    if (options.experiment === undefined) {
      response.status(404).json({ error: NO_EXPERIMENT });
      return;
    }
    const body = request.body as { variant?: unknown; confirm?: unknown } | undefined;
    if (typeof body?.variant !== 'string' || body.confirm !== true) {
      response.status(400).json({ error: 'Shipping needs {"variant": "<key>", "confirm": true}: a person must approve it.' });
      return;
    }
    try {
      response.json(await options.experiment.ship(body.variant));
    } catch (error) {
      if (error instanceof ShipError) {
        const status = error.code === 'completed' ? 409 : error.code === 'unknown_variant' ? 400 : 502;
        response.status(status).json({ error: error.message, ...(error.report === undefined ? {} : { report: error.report }) });
        return;
      }
      response.status(502).json({ error: messageOf(error) });
    }
  });

  if (options.publicDir !== undefined && existsSync(options.publicDir)) {
    app.use(express.static(options.publicDir));
  }

  return {
    app,
    snapshot,
    async close() {
      hub.close();
      await Promise.all([...transports.values()].map((transport) => transport.close().catch(() => {})));
      transports.clear();
    },
  };
}
