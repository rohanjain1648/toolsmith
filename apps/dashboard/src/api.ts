import type { ExperimentView, LiveSnapshot, RefreshOutcome, SessionView, ShipReport, StreamMessage } from '@toolsmith/shopdesk/types';
import { useCallback, useEffect, useState } from 'react';

/** Live ShopDesk traffic over server-sent events, with polling as a fallback. */
export function useLive(): { snapshot: LiveSnapshot | null; connected: boolean } {
  const [snapshot, setSnapshot] = useState<LiveSnapshot | null>(null);
  const [connected, setConnected] = useState(false);

  useEffect(() => {
    let poll: ReturnType<typeof setInterval> | undefined;
    const source = new EventSource('/api/stream');
    source.onopen = () => setConnected(true);
    source.onmessage = (event) => {
      const message = JSON.parse(event.data) as StreamMessage;
      if (message.type === 'snapshot') setSnapshot(message.data);
      else setSnapshot((current) => (current === null ? current : mergeSession(current, message.data)));
    };
    source.onerror = () => {
      setConnected(false);
      poll ??= setInterval(() => {
        fetch('/api/snapshot')
          .then((response) => response.json() as Promise<LiveSnapshot>)
          .then(setSnapshot)
          .catch(() => {});
      }, 3000);
    };
    return () => {
      source.close();
      if (poll !== undefined) clearInterval(poll);
    };
  }, []);

  return { snapshot, connected };
}

function mergeSession(snapshot: LiveSnapshot, session: SessionView): LiveSnapshot {
  const others = snapshot.sessions.filter((existing) => existing.identity !== session.identity);
  return { ...snapshot, sessions: [session, ...others].sort((a, b) => b.startedAt - a.startedAt).slice(0, 60) };
}

export interface ExperimentState {
  view: ExperimentView | null;
  error: string | null;
  reload: () => void;
}

/** The Flagsmith experiment (official results), refetched every 20 seconds. */
export function useExperiment(): ExperimentState {
  const [view, setView] = useState<ExperimentView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const reload = useCallback(() => setTick((value) => value + 1), []);

  useEffect(() => {
    let cancelled = false;
    fetch('/api/experiment')
      .then(async (response) => {
        const body = (await response.json()) as ExperimentView & { error?: string };
        if (cancelled) return;
        if (response.ok) {
          setView(body);
          setError(null);
        } else setError(body.error ?? `ShopDesk answered ${response.status}`);
      })
      .catch((caught: unknown) => !cancelled && setError(String(caught)));
    const timer = setTimeout(reload, 20_000);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [tick, reload]);

  return { view, error, reload };
}

export async function requestRefresh(): Promise<RefreshOutcome> {
  const response = await fetch('/api/experiment/refresh', { method: 'POST' });
  const body = (await response.json()) as RefreshOutcome & { error?: string };
  if (!response.ok) throw new Error(body.error ?? `Refresh failed (${response.status})`);
  return body;
}

export async function shipVariant(variant: string): Promise<ShipReport> {
  const response = await fetch('/api/experiment/ship', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ variant, confirm: true }),
  });
  const body = (await response.json()) as ShipReport & { error?: string };
  if (!response.ok) throw new Error(body.error ?? `Ship failed (${response.status})`);
  return body;
}
