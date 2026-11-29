import type { Response } from 'express';
import type { LiveSnapshot, StreamMessage } from './types';

const KEEP_ALIVE_MS = 15_000;

/**
 * Server-sent events for the dashboard: a snapshot on connect, every session
 * update as it happens, and a fresh snapshot at most every `intervalMs` while
 * anything is changing.
 */
export class StreamHub {
  private readonly clients = new Set<Response>();
  private dirty = false;
  private readonly snapshotTimer: NodeJS.Timeout;
  private readonly keepAliveTimer: NodeJS.Timeout;

  constructor(
    private readonly snapshot: () => LiveSnapshot,
    intervalMs = 2000,
  ) {
    this.snapshotTimer = setInterval(() => {
      if (!this.dirty || this.clients.size === 0) return;
      this.dirty = false;
      this.broadcast({ type: 'snapshot', data: this.snapshot() });
    }, intervalMs);
    this.keepAliveTimer = setInterval(() => {
      for (const client of this.clients) client.write(': keep-alive\n\n');
    }, KEEP_ALIVE_MS);
    this.snapshotTimer.unref();
    this.keepAliveTimer.unref();
  }

  attach(response: Response): void {
    response.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache, no-transform',
      connection: 'keep-alive',
      'x-accel-buffering': 'no',
    });
    this.clients.add(response);
    response.on('close', () => this.clients.delete(response));
    this.write(response, { type: 'snapshot', data: this.snapshot() });
  }

  publish(message: StreamMessage): void {
    this.dirty = true;
    this.broadcast(message);
  }

  close(): void {
    clearInterval(this.snapshotTimer);
    clearInterval(this.keepAliveTimer);
    for (const client of this.clients) client.end();
    this.clients.clear();
  }

  private broadcast(message: StreamMessage): void {
    for (const client of this.clients) this.write(client, message);
  }

  private write(response: Response, message: StreamMessage): void {
    response.write(`data: ${JSON.stringify(message)}\n\n`);
  }
}
