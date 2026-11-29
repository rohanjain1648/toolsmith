import type { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { getSessionCopy, type ResolvedCopy } from '@toolsmith/mcp';
import { seedData } from '../domain/seed';
import { Store } from '../domain/store';
import type { StoreData } from '../domain/types';
import type { CompletionResponse, SessionView } from './types';

/** Variant label for an agent that has connected but not yet been served copy. */
export const PENDING_VARIANT = 'pending';

/** Everything ShopDesk knows about one agent identity (one run). */
export interface AgentState {
  identity: string;
  /** the agent's own store; shared by every MCP session of the same identity */
  store: Store;
  view: SessionView;
  servers: Set<Server>;
  resolved?: ResolvedCopy;
  completion?: CompletionResponse;
}

export class SessionRegistry {
  private readonly agents = new Map<string, AgentState>();
  private readonly restored = new Map<string, SessionView>();
  private readonly data: StoreData = seedData();

  /** The state for an identity, created with a fresh store on first sight. */
  ensure(identity: string, details: { runId?: string; model?: string }): AgentState {
    const existing = this.agents.get(identity);
    if (existing !== undefined) return existing;
    const state: AgentState = {
      identity,
      store: new Store(this.data),
      view: {
        identity,
        ...(details.runId === undefined ? {} : { runId: details.runId }),
        variant: PENDING_VARIANT,
        ...(details.model === undefined ? {} : { model: details.model }),
        calls: [],
        startedAt: Date.now(),
      },
      servers: new Set(),
    };
    this.agents.set(identity, state);
    return state;
  }

  get(identity: string): AgentState | undefined {
    return this.agents.get(identity);
  }

  /** Remember the copy one of this identity's servers was served, for reconnects. */
  captureResolved(state: AgentState): void {
    if (state.resolved !== undefined) return;
    for (const server of state.servers) {
      const resolved = getSessionCopy(server);
      if (resolved !== undefined) {
        state.resolved = resolved;
        return;
      }
    }
  }

  /** A completed session read back from the session log. */
  restore(view: SessionView): void {
    if (!this.agents.has(view.identity)) this.restored.set(view.identity, view);
  }

  views(): SessionView[] {
    const live = [...this.agents.values()].map((state) => state.view);
    const restored = [...this.restored.values()].filter((view) => !this.agents.has(view.identity));
    return [...restored, ...live];
  }
}
