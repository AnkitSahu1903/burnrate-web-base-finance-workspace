import { Card } from '@astryxdesign/core/Card';

export function MetricSummary({ label, items }) {
  return <Card className="metric-summary" padding={0}>
    <dl aria-label={label} className="metric-summary-grid">
      {items.map(({ label, value, hint, href, flow }) => <div key={label} className="metric-summary-item">
        <dt>{href ? <a href={href}>{label}</a> : label}</dt>
        <dd className="metric-summary-value" data-flow={flow}>{value}</dd>
        {hint && <dd className="metric-summary-hint">{hint}</dd>}
      </div>)}
    </dl>
  </Card>;
}
