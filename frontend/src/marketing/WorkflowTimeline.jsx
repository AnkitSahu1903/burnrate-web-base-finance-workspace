import { useId, useState } from 'react';
import './workflow.css';

const steps = [
  ['Record', 'Add income and expenses or import a bank statement.'],
  ['Reconcile', 'Review duplicates and confirm the closing balance.'],
  ['Understand', 'See your burn rate, biggest expenses, and cash runway.'],
  ['Plan', 'Test spending changes and share the results.'],
];

export function WorkflowTimeline() {
  const group = useId();
  const [selected, setSelected] = useState(0);

  return <section className="landing-workflow" id="how-it-works" aria-labelledby="workflow-title">
    <div className="landing-wrap">
      <header className="workflow-intro" data-reveal>
        <p className="landing-kicker">How it works</p>
        <h2 id="workflow-title">From bank statement to <span className="landing-heading-accent">cash decision.</span></h2>
        <p>Four steps to see where your money went and what you can afford next.</p>
      </header>
      <fieldset className="workflow-selector">
        <legend className="sr-only">Select a workflow step</legend>
        <ol className="workflow-steps" role="list" data-reveal style={{ '--workflow-index': selected }}>
          {steps.map(([title, detail], index) => <li key={title} data-complete={index < selected || undefined}
            style={{ '--workflow-delay': `${90 + index * 120}ms` }}>
            <label className="workflow-option">
              <input className="sr-only" type="radio" name={group} value={title} checked={index === selected}
                aria-labelledby={`${group}-title-${index}`} aria-describedby={`${group}-detail-${index}`}
                onChange={() => setSelected(index)} />
              <span className="workflow-number" aria-hidden="true">{index + 1}</span>
              <span className="workflow-copy"><span className="workflow-title" id={`${group}-title-${index}`}>{title}</span>
                <span className="workflow-detail" id={`${group}-detail-${index}`}>{detail}</span></span>
            </label>
          </li>)}
        </ol>
      </fieldset>
    </div>
  </section>;
}
