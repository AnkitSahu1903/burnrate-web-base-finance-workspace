import { AlertTriangle, ArrowRight, CircleAlert, CircleCheck, Info } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { dateLabel } from './api.js';
import { buildOverviewSuggestions, buildSuggestions, prioritizeSuggestions } from './insight-suggestions.js';

const tones = {
  risk: { label: 'Needs attention', Icon: AlertTriangle },
  watch: { label: 'Review', Icon: CircleAlert },
  positive: { label: 'Positive signal', Icon: CircleCheck },
  neutral: { label: 'Ledger finding', Icon: Info },
};

const topics = {
  cash: 'Cash position',
  'no-operating': 'Operating activity',
  empty: 'Getting started',
  'empty-period': 'Selected period',
  comparison: 'Cash-flow change',
  receipt: 'Largest receipt',
  category: 'Top cost category',
  'repeat-expense': 'Recurring costs',
  'repeat-income': 'Recurring income',
  payment: 'Largest expense',
  target: 'Runway target',
  exclusions: 'Excluded cash movements',
  selected: 'Period results',
  history: 'Full history',
};

function InsightPicker({ suggestions, selected, change, name, detailId }) {
  return <fieldset className="recommendations-picker">
    <legend className="sr-only">Choose an insight</legend>
    {suggestions.map(({ key, tone, title }) => {
      const topic = topics[key] ?? title;
      return <label className="recommendations-option" data-tone={tone} key={key}>
        <input className="sr-only" type="radio" name={name} checked={key === selected}
          aria-label={`${topic}, ${tones[tone].label}`} aria-controls={detailId}
          onChange={() => change(key)} />
        <span className="recommendations-option-label">
          <span className="recommendations-dot" aria-hidden="true" />
          {topic}
        </span>
      </label>;
    })}
  </fieldset>;
}

export function OverviewSuggestions({ stats, currency, refreshing, canPlan }) {
  const id = useId();
  const suggestions = buildOverviewSuggestions(stats, { currency, canPlan, cashMinimum: stats.cash.minimum });
  const hasDetails = canPlan && suggestions[0].key !== 'empty';

  return <section className="overview-insights" aria-labelledby={id} aria-busy={refreshing}>
    <div className="snapshot-heading overview-insights-heading">
      <h2 id={id}>Suggested next steps</h2>
      {hasDetails && <a className="overview-insight-link" href="#analytics=insights">View insights <ArrowRight size={14} aria-hidden="true" /></a>}
    </div>
    <div className="overview-insights-cards">
      {suggestions.map(({ key, tone, title, summary, href, action }) => {
        const { Icon, label } = tones[tone];
        return <article className="panel overview-insight" data-tone={tone} key={key}>
          <span className="overview-insight-icon" aria-hidden="true"><Icon size={16} /></span>
          <div>
            <h3>{key === 'empty' ? title : topics[key]}</h3>
            {key !== 'empty' && <span className="overview-insight-status">{label}</span>}
          </div>
          <p>{summary}</p>
          <a className="overview-insight-link overview-stretched-link" href={href}>
            {action} <ArrowRight size={14} aria-hidden="true" />
          </a>
        </article>;
      })}
    </div>
  </section>;
}

export function Recommendations({ stats, currency, refreshing, showOnOpen }) {
  const [selection, setSelection] = useState(null);
  const heading = useRef(null);
  const id = useId();
  const headingId = `${id}-heading`;
  const detailId = `${id}-detail`;
  const suggestions = prioritizeSuggestions(buildSuggestions(stats, { currency, detailed: true, cashMinimum: stats.cash.minimum }));
  const scope = stats.insights?.scope;
  const selected = suggestions.find(({ key }) => key === selection) ?? suggestions[0];
  const { Icon, label } = tones[selected.tone];

  useEffect(() => {
    if (!showOnOpen) return;
    const frame = requestAnimationFrame(() => {
      heading.current?.scrollIntoView({ block: 'start' });
      heading.current?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [showOnOpen]);

  return <section className="panel recommendations"
    data-tone={selected.tone} aria-labelledby={headingId} aria-busy={refreshing}>
    <header className="recommendations-heading">
      <div>
        <h2 id={headingId} ref={heading} tabIndex={-1}>Insights and suggestions</h2>
        {scope?.count > 0 && <p>
          {scope.count.toLocaleString()} recorded {scope.count === 1 ? 'transaction' : 'transactions'} analyzed
          {' · Selected period '}{dateLabel(stats.insights.selected.start)} to {dateLabel(stats.asOf)}
        </p>}
      </div>
    </header>
    <div className={suggestions.length > 1 ? 'recommendations-body recommendations-body-with-picker' : 'recommendations-body'}>
      {suggestions.length > 1 && <InsightPicker suggestions={suggestions} selected={selected.key}
        change={setSelection} name={id} detailId={detailId} />}
      <div className="recommendations-reader">
        <article className="recommendations-detail" data-tone={selected.tone} id={detailId}
          aria-labelledby={`${id}-title`} aria-live="polite" aria-atomic="true">
          <span className="recommendations-status"><Icon size={14} aria-hidden="true" />{label}</span>
          <h3 id={`${id}-title`}>{selected.title}</h3>
          <p>{selected.detail}</p>
          {selected.action && <a className="recommendations-action" href={selected.href}>
            {selected.action} <ArrowRight size={15} aria-hidden="true" />
          </a>}
        </article>
      </div>
    </div>
  </section>;
}
