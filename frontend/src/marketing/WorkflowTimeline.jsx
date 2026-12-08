import './workflow.css';

const steps = [
  ['Record', 'Add income and expenses or import a bank statement.'],
  ['Reconcile', 'Review duplicates and confirm the closing balance.'],
  ['Understand', 'See your burn rate, biggest expenses, and cash runway.'],
  ['Plan', 'Test spending changes and share the results.'],
];

export function WorkflowTimeline() {
  return <section className="landing-workflow" id="how-it-works" aria-labelledby="workflow-title">
    <div className="landing-wrap">
      <header className="workflow-intro" data-reveal>
        <p className="landing-kicker">How it works</p>
        <h2 id="workflow-title">From bank statement to <span className="landing-heading-accent">cash decision.</span></h2>
        <p>Four steps to see where your money went and what you can afford next.</p>
      </header>
      <ol className="workflow-steps" role="list" data-reveal>
        {steps.map(([title, detail], index) => <li key={title} style={{ '--workflow-delay': `${90 + index * 120}ms` }}>
          <span className="workflow-number" aria-hidden="true">{index + 1}</span>
          <div className="workflow-copy"><h3>{title}</h3><p>{detail}</p></div>
        </li>)}
      </ol>
    </div>
  </section>;
}
