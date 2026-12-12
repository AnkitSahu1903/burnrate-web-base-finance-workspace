import { ArrowRight } from 'lucide-react';
import { Card } from '@astryxdesign/core/Card';
import { Stack } from '@astryxdesign/core/Stack';

export function MetricSummary({ label, items, layout = 'grouped' }) {
  const metrics = <dl aria-label={label} className="metric-summary-grid" data-layout={layout}>
    {items.map(({ label, value, hint, href, flow, tone }) => <Stack key={label} className="metric-summary-item" data-overview-tone={tone}>
      <dt>{href ? <a className={layout === 'cards' ? 'overview-stretched-link' : undefined} href={href}>
        {label}{layout === 'cards' && <ArrowRight size={15} aria-hidden="true" />}
      </a> : label}</dt>
      <dd className="metric-summary-value" data-flow={flow}>{value}</dd>
      {hint && <dd className="metric-summary-hint">{hint}</dd>}
    </Stack>)}
  </dl>;

  return layout === 'cards' ? metrics : <Card className="metric-summary" padding={0}>{metrics}</Card>;
}
