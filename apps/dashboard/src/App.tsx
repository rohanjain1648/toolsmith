import { useState } from 'react';
import { useExperiment, useLive } from './api';
import { CopyDiff } from './components/CopyDiff';
import { FailureModes } from './components/FailureModes';
import { ResultsPanel } from './components/ResultsPanel';
import { SessionFeed } from './components/SessionFeed';
import { ShipDialog } from './components/ShipDialog';
import { VariantCompare } from './components/VariantCompare';
import { VerdictBar } from './components/VerdictBar';

export function App() {
  const { snapshot, connected } = useLive();
  const experiment = useExperiment();
  const [shipping, setShipping] = useState(false);

  const treatmentName = experiment.view?.variants.find((variant) => variant !== 'control') ?? 'guided';
  const treatment = snapshot?.variants.find((variant) => variant.variant === treatmentName);

  return (
    <div className="page">
      <header className="masthead">
        <div>
          <p className="product">Toolsmith for ShopDesk</p>
          <h1>{experiment.view?.name ?? 'Tool copy experiment'}</h1>
          <p className="hypothesis">
            {experiment.view?.hypothesis ?? 'Which tool descriptions help AI agents finish support tasks correctly?'}
          </p>
        </div>
        <div className="status-block">
          <span className={`status status-${experiment.view?.status ?? 'unknown'}`}>{experiment.view?.status ?? 'not connected'}</span>
          <span className="muted small">
            Flag <code>{snapshot?.flag ?? 'shopdesk_tool_copy'}</code>
          </span>
          <span className="muted small">
            {snapshot ? `${snapshot.totals.sessions} sessions, ${snapshot.totals.completed} verified` : 'Connecting to ShopDesk…'}
            {!connected && snapshot ? ' (reconnecting)' : ''}
          </span>
        </div>
      </header>

      {snapshot?.warnings.length ? (
        <div className="alert" role="status">
          {snapshot.warnings.map((warning) => (
            <p key={warning}>{warning}</p>
          ))}
        </div>
      ) : null}

      <VerdictBar experiment={experiment.view} treatment={treatment} treatmentName={treatmentName} />

      <main className="grid">
        <VariantCompare variants={snapshot?.variants ?? []} />
        <ResultsPanel experiment={experiment.view} error={experiment.error} onChanged={experiment.reload} onShip={() => setShipping(true)} />
        <FailureModes modes={snapshot?.failureModes ?? []} />
        <SessionFeed sessions={snapshot?.sessions ?? []} />
        {snapshot && <CopyDiff copies={snapshot.copies} />}
      </main>

      {shipping && experiment.view && (
        <ShipDialog experiment={experiment.view} onClose={() => setShipping(false)} onShipped={experiment.reload} />
      )}
    </div>
  );
}
