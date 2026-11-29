import type { ExperimentView, VariantSummary } from '@toolsmith/shopdesk/types';
import { chance, interval, signedPct } from '../format';

interface Props {
  experiment: ExperimentView | null;
  treatment: VariantSummary | undefined;
  treatmentName: string;
}

/**
 * The headline: how likely the treatment copy beats control on the primary
 * metric. Flagsmith's number when it has one; otherwise the live estimate.
 */
export function VerdictBar({ experiment, treatment, treatmentName }: Props) {
  const official = experiment?.results.metrics.find((metric) => metric.primary)?.variants.find((v) => v.key === treatmentName);
  const officialReady = official !== undefined && !official.collecting && official.chanceToWin !== null;
  const live = treatment?.live.task_success ?? null;

  const value = officialReady ? official.chanceToWin! : live?.chanceToWin ?? null;
  const lift = officialReady ? official.lift : live?.lift ?? null;
  const low = officialReady ? official.ciLow : live?.ciLow ?? null;
  const high = officialReady ? official.ciHigh : live?.ciHigh ?? null;
  const source = officialReady ? 'Flagsmith Experimentation' : value === null ? null : 'live estimate, same maths as Flagsmith';
  const position = value === null ? 50 : Math.min(98, Math.max(2, value * 100));

  return (
    <section className="verdict" aria-label="Which tool copy is winning">
      <div className="verdict-text">
        {value === null ? (
          <>
            <p className="verdict-number">Collecting data</p>
            <p className="verdict-caption">
              A result appears once each variant has 50 agent sessions and 5 solved tasks.
            </p>
          </>
        ) : (
          <>
            <p className="verdict-number">{chance(value)}</p>
            <p className="verdict-caption">
              chance that <strong>{treatmentName}</strong> copy beats <strong>control</strong> on task success.
              Lift {signedPct(lift)} (95% interval {interval(low, high)}).
            </p>
          </>
        )}
      </div>
      <div className="tug" role="img" aria-label={value === null ? 'No result yet' : `${chance(value)} chance ${treatmentName} wins`}>
        <span className="tug-end tug-control">control</span>
        <div className="tug-track">
          <div className="tug-zone tug-zone-lose" />
          <div className="tug-zone tug-zone-win" />
          <div className={`tug-needle ${value === null ? 'is-idle' : ''}`} style={{ left: `${position}%` }} />
        </div>
        <span className="tug-end tug-treatment">{treatmentName}</span>
      </div>
      <p className="verdict-source">{source === null ? 'Waiting for traffic' : `Source: ${source}`}</p>
    </section>
  );
}
