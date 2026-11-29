import type { ExperimentView } from '@toolsmith/shopdesk/types';
import { useState } from 'react';
import { requestRefresh } from '../api';
import { chance, interval, num, pct, signedPct } from '../format';

interface Props {
  experiment: ExperimentView | null;
  error: string | null;
  onChanged: () => void;
  onShip: () => void;
}

export function ResultsPanel({ experiment, error, onChanged, onShip }: Props) {
  const [notice, setNotice] = useState<string | null>(null);

  if (experiment === null) {
    return (
      <section className="panel results">
        <h2>Flagsmith results</h2>
        <p className="empty">{error ?? 'Loading the experiment from Flagsmith…'}</p>
      </section>
    );
  }

  const { results } = experiment;
  const refresh = async () => {
    try {
      const outcome = await requestRefresh();
      setNotice(
        outcome.accepted
          ? 'Flagsmith is recomputing results. They update here within a minute.'
          : `Flagsmith refreshed recently. Try again in ${Math.ceil((outcome.retryAfterSeconds ?? 300) / 60)} min.`,
      );
      onChanged();
    } catch (caught) {
      setNotice(caught instanceof Error ? caught.message : String(caught));
    }
  };

  return (
    <section className="panel results">
      <div className="panel-head">
        <h2>Flagsmith results</h2>
        <div className="actions">
          <button type="button" className="button-quiet" onClick={() => void refresh()} disabled={experiment.status === 'completed'}>
            Refresh results
          </button>
          <a className="button-quiet" href={experiment.dashboardLink} target="_blank" rel="noreferrer">
            Open in Flagsmith
          </a>
        </div>
      </div>
      <p className="muted small">
        {results.asOf ? `As of ${new Date(results.asOf).toLocaleString()}` : 'Not computed yet: refresh to ask Flagsmith for results.'}
        {results.isFinal ? ' Final.' : ' ShopDesk asks Flagsmith to recompute every 5 minutes.'}
      </p>
      {notice && <p className="notice">{notice}</p>}
      {results.srmWarning && (
        <p className="alert" role="alert">
          Sample ratio mismatch: traffic did not split as configured, so these results cannot be trusted.
        </p>
      )}
      {results.metrics.length > 0 && (
        <table className="results-table">
          <thead>
            <tr>
              <th scope="col">Metric</th>
              <th scope="col">Variant</th>
              <th scope="col">Identities</th>
              <th scope="col">Value</th>
              <th scope="col">Lift (95% interval)</th>
              <th scope="col">Chance to win</th>
            </tr>
          </thead>
          <tbody>
            {results.metrics.flatMap((metric) =>
              metric.variants.map((variant, index) => (
                <tr key={`${metric.metricId}-${variant.key}`} className={index === 0 ? 'group-start' : ''}>
                  {index === 0 && (
                    <th scope="rowgroup" rowSpan={metric.variants.length}>
                      {metric.name}
                      {metric.primary && <span className="tag">primary</span>}
                      <span className="hint">expected to {metric.expected.replace('_', ' ')}</span>
                    </th>
                  )}
                  <td>{variant.key}</td>
                  <td>{variant.n}</td>
                  <td>{metric.aggregation === 'occurrence' ? pct(variant.value) : num(variant.value)}</td>
                  <td>
                    {variant.key === 'control'
                      ? 'baseline'
                      : variant.collecting
                        ? 'collecting data'
                        : `${signedPct(variant.lift)} (${interval(variant.ciLow, variant.ciHigh)})`}
                  </td>
                  <td>{variant.key === 'control' || variant.collecting ? '' : chance(variant.chanceToWin)}</td>
                </tr>
              )),
            )}
          </tbody>
        </table>
      )}
      <div className="ship-row">
        {experiment.status === 'completed' ? (
          <p>This experiment is complete and its winner is shipped.</p>
        ) : results.recommendation ? (
          <p>
            <strong>{results.recommendation.variant}</strong> wins with {chance(results.recommendation.chanceToWin)} and healthy guardrails.
          </p>
        ) : (
          <p className="muted">No winner yet. Ship needs 95% on the primary metric with no guardrail confidently worse.</p>
        )}
        <button type="button" className="button-primary" onClick={onShip} disabled={experiment.status === 'completed'}>
          Ship a winner
        </button>
      </div>
    </section>
  );
}
