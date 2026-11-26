import { ArrowRight, ChevronDown } from 'lucide-react';
import { useId, useState } from 'react';
import { dateLabel, money, projectedMonthlyCashLabel } from './api.js';

const percent = (part, total) => new Intl.NumberFormat('en', { style: 'percent', maximumFractionDigits: 1 }).format(part / total);

function noOperatingActivity(stats) {
  return stats.transactionCategories.length ? {
    title: 'Record recent operating activity',
    detail: 'Add or review sales and day-to-day expenses for this period. Operating trends use entries that count toward burn.',
  } : {
    title: 'Add your first transactions',
    detail: 'Record income and expenses or import a CSV or bank statement to get recommendations based on your ledger.',
  };
}

function overviewSuggestions(stats, format) {
  const { cash, current, categories, forecast } = stats;
  const suggestions = [];
  if (cash.balance < 0 || (cash.balance === 0 && (forecast.net > 0 || current.net > 0))) {
    suggestions.push({
      title: 'Check available cash before making commitments',
      detail: `The balance used for runway is ${format(cash.balance)}. Reconcile it with your bank balance and prioritize upcoming obligations and collections.`,
    });
  } else if (forecast.months !== null && forecast.target?.gap < 0) {
    suggestions.push({
      title: 'Review spending against your runway target',
      detail: `Estimated runway is ${forecast.months.toFixed(1)} months against your ${forecast.target.months}-month target. Review upcoming discretionary payments and near-term collections.`,
    });
  } else if (current.net > 0 || (forecast.net > 0 && forecast.months !== null)) {
    suggestions.push({
      title: 'Prioritize collections and essential payments',
      detail: current.net > 0
        ? `Operating expenses exceed income by ${format(current.net)} this month. Check expected collections and review costs you can defer.`
        : `Estimated monthly cash burn is ${format(forecast.net)}. Check whether recent inflows are likely to recur before adding fixed costs.`,
    });
  } else if (current.income > 0 || forecast.income > 0) {
    suggestions.push({
      title: 'Set aside cash for upcoming expenses',
      detail: current.income > 0
        ? `You recorded ${format(current.income)} in operating income this month. Check how much is recurring and reserve cash for upcoming bills.`
        : `Estimated monthly operating income is ${format(forecast.income)}. Verify expected collections before relying on it for new commitments.`,
    });
  }

  const largest = categories[0];
  if (largest) {
    suggestions.push({
      title: `Review ${largest.name} expenses first`,
      detail: `${largest.name} is your largest operating expense category this month at ${format(largest.cents)} (${percent(largest.cents, current.expense)} of recorded operating expenses). Review upcoming charges in this category.`,
    });
  }
  if (!current.count && !forecast.expense && !forecast.income) suggestions.push(noOperatingActivity(stats));
  return suggestions;
}

function analyticsSuggestions(stats, format, currency) {
  const { current, trend, forecast, periodExpenses, scenarios } = stats;
  const completed = trend.filter((month) => month.month !== current.month && month.count > 0);
  const expenses = trend.reduce((total, month) => total + month.expense, 0);
  const suggestions = [];
  if (completed.length) {
    const deficits = completed.filter((month) => month.net > 0).length;
    const net = completed.reduce((sum, month) => sum - month.net, 0);
    const outcome = net === 0 ? 'broke even overall' : `recorded a combined operating ${net > 0 ? 'surplus' : 'deficit'} of ${format(Math.abs(net))}`;
    suggestions.push({
      title: deficits ? 'Investigate months with a cash deficit' : 'Check how consistently income covers costs',
      detail: `Expenses exceeded income in ${deficits} of ${completed.length} completed ${completed.length === 1 ? 'month' : 'months'} with operating activity. Those months ${outcome}. ${deficits ? 'Compare one-off payments and collection timing before changing recurring budgets.' : 'Check which receipts are recurring before increasing fixed spending.'}`,
    });
  } else if (current.count) {
    suggestions.push({
      title: 'Build a baseline with completed months',
      detail: 'The selected range has operating records for the current month only. Import completed months to check whether the current cash-flow pattern repeats.',
    });
  }

  const largest = periodExpenses[0];
  if (largest) {
    suggestions.push({
      title: `Review ${largest.name} for savings`,
      detail: `${largest.name} accounts for ${format(largest.cents)} (${percent(largest.cents, expenses)}) of operating expenses in this view, including month to date. Check which charges recur and which can be renegotiated or deferred.`,
    });
  }

  const lowerCosts = scenarios.find(({ change }) => change === -15);
  if (lowerCosts && forecast.expense > lowerCosts.expense) {
    const basis = forecast.provisional
      ? 'If this month’s operating pace continues'
      : `Using the weighted baseline from the last ${forecast.historyMonths} completed ${forecast.historyMonths === 1 ? 'month' : 'months'}`;
    const runway = lowerCosts.months === null ? '' : ` Estimated runway is ${lowerCosts.months.toFixed(1)} months${forecast.months === null ? '' : ` versus the baseline estimate of ${forecast.months.toFixed(1)} months`}.`;
    suggestions.push({
      title: 'Estimated impact of a 15% expense reduction',
      detail: `${basis}, monthly savings are estimated at ${format(forecast.expense - lowerCosts.expense)} with income held steady. The scenario yields ${projectedMonthlyCashLabel(-lowerCosts.net, currency)}.${runway}`,
    });
  }
  return suggestions.length ? suggestions : [noOperatingActivity(stats)];
}

export function Recommendations({ stats, currency, detailed = false, refreshing }) {
  const [expanded, setExpanded] = useState(false);
  const headingId = useId();
  const listId = useId();
  const format = (value) => money(value, currency);
  const suggestions = detailed ? analyticsSuggestions(stats, format, currency) : overviewSuggestions(stats, format);
  const hasMore = suggestions.length > 1;
  const title = detailed ? 'Insights and Suggestion' : 'The Suggestions';
  const visibleSuggestions = expanded ? suggestions : suggestions.slice(0, 1);
  return <section className="panel recommendations" aria-labelledby={headingId}>
    <h2 id={headingId} className="recommendations-heading">
      {hasMore ? <button className="recommendations-toggle" type="button" aria-expanded={expanded} aria-controls={listId} onClick={() => setExpanded((value) => !value)}>
        {title}<ChevronDown className="recommendations-chevron" size={17} aria-hidden="true" />
      </button> : title}
    </h2>
    <div className="recommendations-content" aria-busy={refreshing}>
      <div className="recommendations-meta">
        <p>Based on the latest transactional records.</p>
        {(!hasMore || expanded) && <a className="text-link" href="#transactions">View transactions <ArrowRight size={14} /></a>}
      </div>
      {detailed && expanded && <p className="recommendations-period">{stats.trend.length}-month view through {dateLabel(stats.asOf)}</p>}
      <ul id={listId} className="recommendations-list">
        {visibleSuggestions.map(({ title, detail }) => <li key={title}><h3>{title}</h3><p>{detail}</p></li>)}
      </ul>
    </div>
  </section>;
}
