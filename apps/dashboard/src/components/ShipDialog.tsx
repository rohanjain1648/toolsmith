import type { ExperimentView, ShipReport } from '@toolsmith/shopdesk/types';
import { useEffect, useRef, useState } from 'react';
import { shipVariant } from '../api';

interface Props {
  experiment: ExperimentView;
  onClose: () => void;
  onShipped: () => void;
}

/** A person approves the exact Flagsmith calls before anything changes. */
export function ShipDialog({ experiment, onClose, onShipped }: Props) {
  const recommended = experiment.results.recommendation?.variant;
  const [variant, setVariant] = useState(recommended ?? experiment.variants[1] ?? 'control');
  const [approved, setApproved] = useState(false);
  const [busy, setBusy] = useState(false);
  const [report, setReport] = useState<ShipReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    dialog.current?.showModal();
  }, []);

  const steps = experiment.shipPlans[variant] ?? [];
  const ship = async () => {
    setBusy(true);
    setError(null);
    try {
      setReport(await shipVariant(variant));
      onShipped();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setBusy(false);
    }
  };

  return (
    <dialog ref={dialog} className="ship-dialog" onClose={onClose} aria-labelledby="ship-title">
      <h2 id="ship-title">Ship a winner</h2>
      {report ? (
        <>
          <p>
            Shipped <strong>{report.variant}</strong>. Every new agent session now gets its copy, and Flagsmith's audit log records the change.
          </p>
          <ol className="steps">
            {report.steps.map((step) => (
              <li key={step.call} className={step.ok ? 'step-ok' : 'step-failed'}>
                <code>{step.call}</code>
              </li>
            ))}
          </ol>
          <button type="button" className="button-primary" onClick={() => dialog.current?.close()}>
            Close
          </button>
        </>
      ) : (
        <>
          <fieldset className="variant-choice">
            <legend>Variant to serve to every agent</legend>
            {experiment.variants.map((key) => (
              <label key={key}>
                <input type="radio" name="variant" value={key} checked={variant === key} onChange={() => setVariant(key)} />
                {key}
                {key === recommended && <span className="tag">recommended</span>}
              </label>
            ))}
          </fieldset>
          {recommended === undefined && (
            <p className="alert">Flagsmith has no confident winner yet. Shipping now overrides the experiment's evidence.</p>
          )}
          <p>This runs these Flagsmith API calls, in order:</p>
          <ol className="steps">
            {steps.map((step) => (
              <li key={step.call}>
                <code>{step.call}</code>
                <span className="muted">{step.purpose}</span>
              </li>
            ))}
          </ol>
          <label className="approve">
            <input type="checkbox" checked={approved} onChange={(event) => setApproved(event.target.checked)} />I approve shipping{' '}
            <strong>{variant}</strong> and ending the experiment.
          </label>
          {error && (
            <p className="alert" role="alert">
              {error}
            </p>
          )}
          <div className="dialog-actions">
            <button type="button" className="button-quiet" onClick={() => dialog.current?.close()}>
              Cancel
            </button>
            <button type="button" className="button-primary" disabled={!approved || busy} onClick={() => void ship()}>
              {busy ? 'Shipping…' : `Ship ${variant}`}
            </button>
          </div>
        </>
      )}
    </dialog>
  );
}
