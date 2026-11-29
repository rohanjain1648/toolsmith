import type { SessionView } from '@toolsmith/shopdesk/types';
import { shortId } from '../format';
import { variantClass } from './VariantCompare';

export function SessionFeed({ sessions }: { sessions: SessionView[] }) {
  return (
    <section className="panel feed">
      <h2>Live sessions</h2>
      {sessions.length === 0 ? (
        <p className="empty">Sessions appear here the moment an agent connects to ShopDesk.</p>
      ) : (
        <ul className="feed-list">
          {sessions.slice(0, 24).map((session) => (
            <li key={session.identity} className="feed-item">
              <span className={`chip chip-${variantClass(session.variant)}`}>{session.variant}</span>
              <span className="feed-main">
                <span className="feed-task">{session.taskTitle ?? 'Working…'}</span>
                <span className="muted small">
                  {shortId(session.identity)} {session.model ?? session.client ?? 'unknown agent'}
                </span>
              </span>
              <span className="calls" aria-label={`${session.calls.length} tool calls`}>
                {session.calls.slice(-14).map((call, index) => (
                  <i
                    key={`${call.at}-${index}`}
                    className={call.outcome === 'ok' ? 'call call-ok' : 'call call-error'}
                    title={`${call.tool}: ${call.outcome}${call.message ? `, ${call.message}` : ''}`}
                  />
                ))}
              </span>
              <span
                className={session.verdict ? (session.verdict.pass ? 'verdict-pill pass' : 'verdict-pill fail') : 'verdict-pill running'}
                title={session.verdict?.reasons.join('\n') ?? ''}
              >
                {session.verdict ? (session.verdict.pass ? 'Solved' : 'Not solved') : 'Running'}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
