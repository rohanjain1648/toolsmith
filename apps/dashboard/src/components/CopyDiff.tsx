import type { CopyBundle } from '@toolsmith/shopdesk/types';
import { useState } from 'react';
import { variantClass } from './VariantCompare';

/** What each variant tells agents about one tool. */
export function CopyDiff({ copies }: { copies: Record<string, CopyBundle> }) {
  const names = Object.keys(copies);
  const tools = Object.keys(copies[names[0] ?? '']?.tools ?? {});
  const [tool, setTool] = useState('refund_order');
  const current = tools.includes(tool) ? tool : tools[0];
  if (current === undefined) return null;

  return (
    <section className="panel copy">
      <div className="panel-head">
        <h2>What agents read</h2>
        <label className="select">
          Tool
          <select value={current} onChange={(event) => setTool(event.target.value)}>
            {tools.map((name) => (
              <option key={name}>{name}</option>
            ))}
          </select>
        </label>
      </div>
      <div className="copy-columns">
        {names.map((name) => {
          const copy = copies[name]?.tools[current];
          return (
            <article key={name} className={`copy-card copy-${variantClass(name)}`}>
              <h3>{name}</h3>
              <p className="copy-description">{copy?.description}</p>
              <dl>
                {Object.entries(copy?.params ?? {}).map(([param, text]) => (
                  <div key={param}>
                    <dt>
                      <code>{param}</code>
                    </dt>
                    <dd>{text}</dd>
                  </div>
                ))}
              </dl>
            </article>
          );
        })}
      </div>
    </section>
  );
}
