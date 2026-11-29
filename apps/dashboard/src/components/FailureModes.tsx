import type { FailureMode } from '@toolsmith/shopdesk/types';
import { variantClass } from './VariantCompare';

/** The "why" behind the numbers: which calls fail, how, and in which copy. */
export function FailureModes({ modes }: { modes: FailureMode[] }) {
  const top = modes.slice(0, 8);
  const max = Math.max(...top.map((mode) => mode.count), 1);
  return (
    <section className="panel failures">
      <h2>How agents fail</h2>
      {top.length === 0 ? (
        <p className="empty">No failed tool calls yet.</p>
      ) : (
        <ul className="failure-list">
          {top.map((mode) => (
            <li key={`${mode.variant}-${mode.tool}-${mode.outcome}-${mode.message}`}>
              <div className="failure-head">
                <span className={`chip chip-${variantClass(mode.variant)}`}>{mode.variant}</span>
                <code>{mode.tool}</code>
                <span className="count">{mode.count}</span>
              </div>
              <span className="meter">
                <span className={`meter-fill fill-${variantClass(mode.variant)}`} style={{ width: `${(mode.count / max) * 100}%` }} />
              </span>
              <p className="failure-message">{mode.message}</p>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
