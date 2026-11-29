import type { Inference, VariantSummary } from '@toolsmith/shopdesk/types';
import { chance, num, pct, signedPct } from '../format';

interface Row {
  label: string;
  hint: string;
  value: (variant: VariantSummary) => number | null;
  format: (value: number | null) => string;
  live: (variant: VariantSummary) => Inference | null;
  better: 'higher' | 'lower';
}

const ROWS: Row[] = [
  { label: 'Tasks solved', hint: 'verified against the store', value: (v) => v.successRate, format: pct, live: (v) => v.live.task_success, better: 'higher' },
  { label: 'Tool errors', hint: 'per session', value: (v) => v.errorsPerSession, format: num, live: (v) => v.live.tool_error, better: 'lower' },
  { label: 'Tool calls', hint: 'per session (guardrail)', value: (v) => v.callsPerSession, format: num, live: (v) => v.live.tool_call, better: 'lower' },
  { label: 'Tokens', hint: 'per session (guardrail)', value: (v) => v.tokensPerSession, format: num, live: (v) => v.live.agent_tokens, better: 'lower' },
];

export function VariantCompare({ variants }: { variants: VariantSummary[] }) {
  const shown = variants.filter((variant) => variant.variant !== 'fallback');
  if (shown.length === 0) {
    return (
      <section className="panel compare">
        <h2>Agents so far</h2>
        <p className="empty">No agent has connected yet. Start the runner to send real agents to ShopDesk.</p>
      </section>
    );
  }
  return (
    <section className="panel compare">
      <h2>Agents so far</h2>
      <div className="legend" aria-label="Legend">
        {shown.map((variant) => (
          <span key={variant.variant} className="legend-item">
            <i className={`swatch swatch-${variantClass(variant.variant)}`} />
            {variant.variant} <span className="muted">{variant.sessions} sessions</span>
          </span>
        ))}
      </div>
      <table className="compare-table">
        <thead>
          <tr>
            <th scope="col">Measure</th>
            {shown.map((variant) => (
              <th scope="col" key={variant.variant}>
                {variant.variant}
              </th>
            ))}
            <th scope="col">Live chance to win</th>
          </tr>
        </thead>
        <tbody>
          {ROWS.map((row) => {
            const max = Math.max(...shown.map((variant) => row.value(variant) ?? 0), 1e-9);
            const treatment = shown.find((variant) => variant.variant !== 'control');
            const inference = treatment === undefined ? null : row.live(treatment);
            return (
              <tr key={row.label}>
                <th scope="row">
                  {row.label}
                  <span className="hint">{row.hint}</span>
                </th>
                {shown.map((variant) => {
                  const value = row.value(variant);
                  return (
                    <td key={variant.variant}>
                      <span className="value">{row.format(value)}</span>
                      <span className="meter">
                        <span
                          className={`meter-fill fill-${variantClass(variant.variant)}`}
                          style={{ width: `${((value ?? 0) / max) * 100}%` }}
                        />
                      </span>
                    </td>
                  );
                })}
                <td className="chance-cell" title={inference ? `Lift ${signedPct(inference.lift)}` : 'Needs 50 sessions per variant'}>
                  {inference ? `${chance(inference.chanceToWin)} (${row.better} is better)` : 'collecting'}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </section>
  );
}

export function variantClass(variant: string): string {
  return variant === 'control' ? 'control' : variant === 'fallback' || variant === 'pending' ? 'other' : 'treatment';
}
