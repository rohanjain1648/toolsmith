import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  type CallToolResult,
} from '@modelcontextprotocol/sdk/types.js';
import { applyCopy, parseCopyBundle } from './copy';
import { describeZodError, type Outcome } from './outcome';
import { toListing, type ToolDefinition, type ToolListing } from './tool';

export type TraitValue = string | number | boolean;
export type Traits = Record<string, TraitValue>;

/** The parts of a Flagsmith flag Toolsmith reads (a subset of the SDK's `Flag`). */
export interface ExperimentFlag {
  value: unknown;
  enabled?: boolean;
  /** the variant key the identity was bucketed into (`control` or an option key) */
  variant?: string;
  experiment?: { inExperiment: boolean };
}

/**
 * The slice of the Flagsmith Node SDK (`@flagsmith/nodejs` ≥ 9.1, created with
 * `enableEvents: true`) that Toolsmith uses. A real `Flagsmith` instance fits.
 */
export interface FlagsmithLike {
  getExperimentFlag(feature: string, identifier: string, traits?: Traits): Promise<ExperimentFlag>;
  trackEvent(event: string, opts: { identifier: string; value?: number; metadata?: Record<string, unknown> }): void;
}

export type ToolsmithEvent =
  | {
      type: 'session.copy';
      identity: string;
      variant: string;
      inExperiment: boolean;
      traits: Traits;
      warnings: string[];
      at: number;
    }
  | {
      type: 'tool.call';
      identity: string;
      variant: string;
      tool: string;
      outcome: Outcome;
      message?: string;
      args: unknown;
      durationMs: number;
      at: number;
    };

export interface ToolsmithOptions<C> {
  /** `null` serves base copy to everyone (no experiment, no events) */
  flagsmith: FlagsmithLike | null;
  /** the multivariate flag whose value is a copy bundle */
  flag: string;
  tools: ToolDefinition<C>[];
  /** local hook for dashboards and logs; never affects the session */
  observer?: (event: ToolsmithEvent) => void;
  /** give up on Flagsmith after this long and serve base copy (default 3000 ms) */
  flagTimeoutMs?: number;
  logger?: { warn(message: string): void };
}

export interface SessionOptions<C> {
  /** the Flagsmith identity for this agent session */
  identity: string;
  traits?: Traits;
  context: C;
  /** copy already resolved for this identity (e.g. on reconnect); skips Flagsmith */
  resolved?: ResolvedCopy;
}

export interface ResolvedCopy {
  variant: string;
  inExperiment: boolean;
  tools: ToolListing[];
  warnings: string[];
}

/** Variant name for sessions served base copy because the flag could not be used. */
export const FALLBACK_VARIANT = 'fallback';
export const DEFAULT_FLAG_TIMEOUT_MS = 3000;
/** Event names sent to Flagsmith for every tool call / every failed tool call. */
export const TOOL_CALL_EVENT = 'tool_call';
export const TOOL_ERROR_EVENT = 'tool_error';

const sessionCopies = new WeakMap<Server, ResolvedCopy>();

/** The copy a session's server was served, once its first request resolved it. */
export function getSessionCopy(server: Server): ResolvedCopy | undefined {
  return sessionCopies.get(server);
}

type CallResolution = { outcome: 'ok'; data: unknown } | { outcome: Exclude<Outcome, 'ok'>; message: string };

export class Toolsmith<C> {
  private readonly base: ToolListing[];
  private readonly byName: Map<string, ToolDefinition<C>>;
  private warnedTrackFailure = false;

  constructor(private readonly options: ToolsmithOptions<C>) {
    this.base = options.tools.map((tool) => toListing(tool as ToolDefinition<never>));
    this.byName = new Map(options.tools.map((tool) => [tool.name, tool]));
  }

  /** Evaluate the copy flag for an identity (recording an exposure if it is enrolled). */
  async resolveCopy(identity: string, traits: Traits): Promise<ResolvedCopy> {
    const { flagsmith, flag } = this.options;
    if (flagsmith === null) return this.fallback('Flagsmith is not configured; serving base copy.');

    let result: ExperimentFlag;
    try {
      result = await withTimeout(
        flagsmith.getExperimentFlag(flag, identity, traits),
        this.options.flagTimeoutMs ?? DEFAULT_FLAG_TIMEOUT_MS,
      );
    } catch (error) {
      return this.fallback(`Flagsmith unavailable (${errorMessage(error)}); serving base copy.`);
    }
    if (result.enabled === false) return this.fallback(`Flag "${flag}" is disabled; serving base copy.`);
    if (result.value === null || result.value === undefined || result.value === '') {
      return this.fallback(`Flag "${flag}" has no value; serving base copy.`);
    }

    const parsed = parseCopyBundle(result.value);
    const applied = applyCopy(this.base, parsed.bundle);
    return {
      variant: result.variant ?? 'control',
      inExperiment: result.experiment?.inExperiment ?? false,
      tools: applied.tools,
      warnings: [...parsed.warnings, ...applied.warnings],
    };
  }

  /** A fresh MCP server for one agent session. Connect it to that session's transport. */
  createServer(info: { name: string; version: string }, session: SessionOptions<C>): Server {
    const server = new Server(info, { capabilities: { tools: {} } });

    let resolving: Promise<ResolvedCopy> | undefined;
    const ensureCopy = (): Promise<ResolvedCopy> => {
      resolving ??= (async () => {
        const traits = this.traitsFor(server, session);
        const resolved = session.resolved ?? (await this.resolveCopy(session.identity, traits));
        sessionCopies.set(server, resolved);
        for (const warning of resolved.warnings) this.options.logger?.warn(`[toolsmith] ${warning}`);
        this.emit({
          type: 'session.copy',
          identity: session.identity,
          variant: resolved.variant,
          inExperiment: resolved.inExperiment,
          traits,
          warnings: resolved.warnings,
          at: Date.now(),
        });
        return resolved;
      })();
      return resolving;
    };

    server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: (await ensureCopy()).tools }));
    server.setRequestHandler(CallToolRequestSchema, async (request) => {
      const { variant } = await ensureCopy();
      return this.callTool(request.params.name, request.params.arguments, session, variant);
    });
    return server;
  }

  private async callTool(
    name: string,
    args: unknown,
    session: SessionOptions<C>,
    variant: string,
  ): Promise<CallToolResult> {
    const started = Date.now();
    const resolution = await this.runTool(name, args, session, variant);

    this.track(session.identity, name, resolution.outcome, variant);
    this.emit({
      type: 'tool.call',
      identity: session.identity,
      variant,
      tool: name,
      outcome: resolution.outcome,
      ...(resolution.outcome === 'ok' ? {} : { message: resolution.message }),
      args,
      durationMs: Date.now() - started,
      at: Date.now(),
    });

    if (resolution.outcome === 'ok') {
      return { content: [{ type: 'text', text: JSON.stringify(resolution.data, null, 2) }] };
    }
    return { content: [{ type: 'text', text: resolution.message }], isError: true };
  }

  private async runTool(
    name: string,
    args: unknown,
    session: SessionOptions<C>,
    variant: string,
  ): Promise<CallResolution> {
    const definition = this.byName.get(name);
    if (definition === undefined) return { outcome: 'unknown_tool', message: `Unknown tool: ${name}` };

    const parsed = definition.input.safeParse(args ?? {});
    if (!parsed.success) return { outcome: 'invalid_arguments', message: describeZodError(parsed.error) };

    try {
      const result = await definition.handler(parsed.data, {
        identity: session.identity,
        variant,
        context: session.context,
      });
      return result.ok ? { outcome: 'ok', data: result.data } : { outcome: 'rejected', message: result.message };
    } catch (error) {
      this.options.logger?.warn(`[toolsmith] tool "${name}" threw: ${errorMessage(error)}`);
      return { outcome: 'exception', message: 'Internal error' };
    }
  }

  private track(identity: string, tool: string, outcome: Outcome, variant: string): void {
    const { flagsmith } = this.options;
    if (flagsmith === null) return;
    const metadata = { tool, outcome, variant };
    try {
      flagsmith.trackEvent(TOOL_CALL_EVENT, { identifier: identity, metadata });
      if (outcome !== 'ok') flagsmith.trackEvent(TOOL_ERROR_EVENT, { identifier: identity, metadata });
    } catch (error) {
      if (!this.warnedTrackFailure) {
        this.warnedTrackFailure = true;
        this.options.logger?.warn(
          `[toolsmith] could not record events (${errorMessage(error)}); is the Flagsmith client created with enableEvents: true?`,
        );
      }
    }
  }

  private traitsFor(server: Server, session: SessionOptions<C>): Traits {
    const traits: Traits = { ...session.traits };
    const client = server.getClientVersion();
    if (client?.name) traits.client_name = client.name;
    if (client?.version) traits.client_version = client.version;
    return traits;
  }

  private fallback(warning: string): ResolvedCopy {
    return { variant: FALLBACK_VARIANT, inExperiment: false, tools: this.base, warnings: [warning] };
  }

  private emit(event: ToolsmithEvent): void {
    try {
      this.options.observer?.(event);
    } catch (error) {
      this.options.logger?.warn(`[toolsmith] observer threw: ${errorMessage(error)}`);
    }
  }
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`timed out after ${ms} ms`)), ms);
    timer.unref?.();
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
