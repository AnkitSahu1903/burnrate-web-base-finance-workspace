import { dateLabel, money } from './api.js';

const DAY = 86_400_000;
const monthLabel = (month) => dateLabel(month, { month: 'long', year: 'numeric' });
const nextDate = (month, day = 1, offset = 0) => {
  const date = new Date(`${month}-01T00:00:00Z`);
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + offset, day)).toISOString().slice(0, 10);
};
const dateRange = (first, last) => first === last ? dateLabel(first) : `${dateLabel(first)} to ${dateLabel(last)}`;
const percentage = (part, total) => new Intl.NumberFormat('en', { style: 'percent', maximumFractionDigits: 1 }).format(part / total);
const transactionLink = (filters = {}) => {
  const query = new URLSearchParams(filters).toString();
  return query ? `#transactions=${encodeURIComponent(query)}` : '#transactions';
};
const ledger = (filters, action = 'View transactions') => ({ action, href: transactionLink(filters) });
const plan = (canPlan, action = 'View the runway estimate', href = '#runway') => canPlan ?
  { action, href } : ledger();
const describeChange = (name, change, format) => change ?
  `${name} ${change > 0 ? 'rose' : 'fell'} by ${format(Math.abs(change))}` : `${name} stayed the same`;
const countLabel = (n, noun) => `${n.toLocaleString()} ${noun}${n === 1 ? '' : 's'}`;
const entryLink = (item, type) => ledger({ type, category: item.category, from: item.date, to: item.date, entry: item.id }, 'Find this transaction');

function hasReliableCash({ cash, asOf, bankPending }) {
  if (!cash.reconciledAsOf || bankPending) return false;
  const age = (+new Date(asOf) - +new Date(cash.reconciledAsOf)) / DAY;
  const incomplete = cash.source === 'accounts' && (cash.unassigned || cash.accounts.some(({ asOf: closing }) => !closing));
  return age >= 0 && age <= 14 && !incomplete;
}

function cashInsight(stats, options) {
  const { insights: { recentMonths, month }, cash, forecast } = stats;
  const { currency, canPlan, cashMinimum } = options;
  const format = (value) => money(value, currency);
  const active = recentMonths.filter(({ count }) => count);
  const deficits = active.filter(({ net }) => net < 0);
  const totalNet = active.reduce((total, item) => total + item.net, 0);
  const historicalRange = recentMonths.length ? dateRange(nextDate(recentMonths[0].month), nextDate(stats.current.month, 0)) : '';
  const confirmed = hasReliableCash(stats);
  if (confirmed && cash.balance <= 0) return {
    key: 'cash', tone: 'risk', title: 'The cash estimate is at or below zero',
    summary: `Estimated cash is ${format(cash.balance)}. Check expected receipts before taking on new costs.`,
    detail: `Estimated cash is ${format(cash.balance)} as of ${dateLabel(stats.asOf)}. This month’s recorded operating income was ${format(month.income)} and expenses were ${format(month.expense)}. Review the next scheduled receipts and payments before taking on new costs.`,
    ...plan(canPlan),
  };

  if (deficits.length >= 2 && totalNet < 0) return {
    key: 'cash', tone: 'risk', title: 'Operating records show a sustained cash shortfall',
    summary: `${format(-totalNet)} operating shortfall over the last ${recentMonths.length} completed months. Review upcoming costs and receipts.`,
    detail: `From ${historicalRange}, expenses exceeded income in ${deficits.length} of ${active.length} months with operating activity. The total operating shortfall was ${format(-totalNet)}. ${forecast.net > 0 && !forecast.provisional ? `Recent records project ${format(forecast.net)} in monthly burn. ` : ''}Check which costs can be delayed or reduced and which receipts are expected next.`,
    ...plan(canPlan, 'Review upcoming cash commitments', '#runway=payments'),
  };

  const sustainedSurplus = recentMonths.length === 3 && recentMonths.every(({ net, income, expense }) => net > 0 && income > 0 && expense > 0);
  if (sustainedSurplus && confirmed && cash.balance > Math.max(0, cashMinimum) && month.expense > 0 && month.net > 0) {
    const buffer = Math.min(...recentMonths.map(({ net }) => net));
    return {
      key: 'cash', tone: 'positive', title: 'You have room to model a small expansion',
      summary: `The smallest of the last three monthly surpluses was ${format(buffer)}. Use it to test an expansion scenario.`,
      detail: `Operating income covered costs in all three completed months from ${historicalRange}. The smallest monthly surplus was ${format(buffer)}, and estimated cash is ${format(cash.balance)}. Use ${format(buffer)} as an upper bound to test in a scenario. Check upcoming payments and expected receipts before committing.`,
      ...plan(canPlan, 'Compare an expansion scenario', '#runway=scenarios'),
    };
  }

  if (month.net > 0) {
    const reason = !confirmed ? 'Confirm the cash balance and review any pending or unassigned activity' :
      active.length < 3 ? 'Review more completed months for a steadier baseline' :
      cash.balance <= cashMinimum ? 'Check the scheduled payments against your minimum cash target' :
      'Check whether the surplus repeats across completed months';
    return {
      key: 'cash', tone: 'watch', title: 'This month has a recorded operating surplus',
      summary: `Operating income is ahead by ${format(month.net)} this month. ${reason} before adding costs.`,
      detail: `Operating income is ${format(month.income)} and expenses are ${format(month.expense)}, leaving a ${format(month.net)} surplus through ${dateLabel(stats.asOf)}. ${reason} before adding a recurring cost.`,
      ...(!confirmed ? { action: 'Review cash sources', href: '#settings=cash' } : plan(canPlan)),
    };
  }
  if (!month.count) return {
    key: 'cash', tone: 'watch', title: `No operating transactions recorded in ${monthLabel(stats.current.month)}`,
    summary: 'Record this month’s receipts and payments to see how cash flow is tracking.',
    detail: `The latest operating history in this view comes from earlier months. Import or record current receipts and payments to see how this month is tracking.`,
    ...ledger({ from: nextDate(stats.current.month), to: stats.asOf }, 'Check this month’s ledger'),
  };
  if (!month.net) return {
    key: 'cash', tone: 'watch', title: 'Operating income and expenses are even this month',
    summary: `Income and expenses are both ${format(month.income)}. Check upcoming payments before adding costs.`,
    detail: `Through ${dateLabel(stats.asOf)}, the ledger shows ${format(month.income)} in operating income and the same amount in expenses. Check upcoming cash commitments before adding recurring costs.`,
    ...plan(canPlan),
  };
  return {
    key: 'cash', tone: 'risk', title: 'Operating expenses are ahead of collections this month',
    summary: `Costs exceeded income by ${format(-month.net)} this month. Check expected receipts and review major costs.`,
    detail: `Through ${dateLabel(stats.asOf)}, ${format(month.expense)} in operating costs exceeded ${format(month.income)} in operating income by ${format(-month.net)}. Check expected receipts and review this month’s largest costs.`,
    ...ledger({ from: nextDate(stats.current.month), to: stats.asOf }, 'Review this month’s activity'),
  };
}

function targetInsight(stats, { currency, canPlan }) {
  const { cash, forecast } = stats;
  if (!canPlan || !hasReliableCash(stats) || cash.balance <= 0 || !forecast.target || forecast.provisional || forecast.net <= 0 ||
      stats.insights.recentMonths.length < 3 || !stats.insights.recentMonths.every(({ count }) => count)) return null;
  const format = (value) => money(value, currency);
  const maximum = Math.floor(cash.balance / forecast.target.months);
  const change = maximum - forecast.net;
  if (!change) return null;
  return {
    key: 'target', tone: change < 0 ? 'risk' : 'neutral',
    title: change < 0 ? `Close a ${format(-change)} monthly gap to your runway target` :
      `Your runway is above the ${forecast.target.months}-month target`,
    detail: `At ${format(cash.balance)} in estimated cash, the target allows ${format(maximum)} in monthly net burn. The ledger currently projects ${format(forecast.net)}. ${change < 0 ? 'Test lower costs or more collections against that gap.' : 'Use the difference to test a cost change in the forecast.'}`,
    action: change < 0 ? 'Model this spending reduction' : 'Model the difference',
    href: `#runway=cost/${(change / 100).toFixed(2)}`,
  };
}

function monthComparison(stats, format) {
  const { current, previous, day } = stats.insights.comparable;
  if (!current.count || !previous.count) return null;
  const month = stats.current.month;
  const before = nextDate(month, day, -1);
  const through = nextDate(month, day);
  const difference = current.net - previous.net;
  const incomeChange = current.income - previous.income;
  const formerCategories = new Map(previous.expenses.map(({ name, cents }) => [name, cents]));
  const latestCategories = new Map(current.expenses.map(({ name, cents }) => [name, cents]));
  const spendingChange = current.expense - previous.expense;
  const changes = [...new Set([...formerCategories.keys(), ...latestCategories.keys()])].map((name) => ({
    name, difference: (latestCategories.get(name) ?? 0) - (formerCategories.get(name) ?? 0),
  })).filter((item) => Math.sign(item.difference) === Math.sign(spendingChange) && item.difference !== 0)
    .sort((a, b) => Math.abs(b.difference) - Math.abs(a.difference) || a.name.localeCompare(b.name));
  const driver = changes[0];
  const result = (cents) => cents === 0 ? 'break-even' : `a ${format(Math.abs(cents))} ${cents > 0 ? 'surplus' : 'shortfall'}`;
  const reason = driver ? ` ${driver.name} had the biggest recorded ${driver.difference > 0 ? 'increase' : 'decrease'} among expense categories at ${format(Math.abs(driver.difference))}.` : '';
  const nextStep = difference > 0 ? 'Check if the improvement can repeat.' :
    spendingChange > Math.max(0, -incomeChange) && driver ? `Review ${driver.name} costs.` : 'Check expected receipts.';
  return {
    key: 'comparison', tone: difference < 0 ? 'risk' : difference > 0 ? current.net < 0 ? 'watch' : 'positive' : 'neutral',
    title: difference ? `Operating cash flow ${difference > 0 ? 'improved' : 'worsened'} by ${format(Math.abs(difference))}` : 'Operating cash flow is level with last month’s pace',
    summary: difference ? `Cash flow ${difference > 0 ? 'improved' : 'worsened'} by ${format(Math.abs(difference))} versus this point last month. ${nextStep}` : undefined,
    detail: `Through day ${day} of each month, cash flow moved from ${result(previous.net)} in ${monthLabel(before.slice(0, 7))} to ${result(current.net)} in ${monthLabel(month)}. ${describeChange('Income', incomeChange, format)}, and ${describeChange('spending', spendingChange, format)}.${reason}`,
    ...ledger(driver ? { category: driver.name, type: 'expense', from: nextDate(month, 1, -1), to: through } :
      { from: nextDate(month), to: through }, driver ? `Review ${driver.name} transactions` : 'Review this month’s transactions'),
  };
}

function categoryInsight(group, totals, from, to, format, period) {
  if (!group || !totals.expense) return null;
  const share = percentage(group.cents, totals.expense);
  const advice = {
    Payroll: 'Use the payroll amount to test any proposed hires in a scenario.',
    Infrastructure: 'Review these charges for resources you can resize or turn off.',
    Software: 'Check the recurring tools in this category for unused or overlapping subscriptions.',
    Marketing: 'Compare the largest campaigns with the sales they were intended to generate.',
  }[group.name] ?? 'Review the largest payments in this category and identify which will repeat.';
  return {
    key: 'category', tone: group.cents / totals.expense >= 0.5 ? 'watch' : 'neutral', title: `${group.name} is your largest recorded expense category`,
    summary: `${group.name} accounted for ${share} of spending ${period}. ${advice}`,
    detail: `${countLabel(group.count, 'transaction')} totaled ${format(group.cents)} ${period}. That is ${share} of the ${format(totals.expense)} in operating expenses. ${advice}`,
    ...ledger({ type: 'expense', category: group.name, from, to }, `Review ${group.name} expenses`),
  };
}

function repeatedInsight(repeated, type, format) {
  const candidates = repeated.filter((item) => item.type === type);
  if (!candidates.length) return null;
  const item = type === 'expense' ? candidates.find(({ category }) => category !== 'Payroll') ?? candidates[0] : candidates[0];
  const monthly = item.min === item.max ? `${format(item.min)} each month` :
    `${format(item.min)} to ${format(item.max)} per month`;
  return {
    key: `repeat-${type}`, tone: 'neutral',
    title: type === 'expense' ? `“${item.description}” was paid in three straight months` : `“${item.description}” brought in cash in three straight months`,
    summary: type === 'expense' ? `“${item.description}” cost ${monthly} over three months. Check when it’s due again.` : undefined,
    detail: `Entries with that description in ${item.category} totaled ${format(item.total)} in the last three completed months, at ${monthly}. ${type === 'expense' ?
      'Check whether this charge is expected to repeat, then add it to the cash plan.' :
      'Check the next expected receipt date before relying on this income in the cash plan.'}`,
    ...ledger({ type, category: item.category, q: item.description, from: item.first, to: item.last }, 'Review the recurring entries'),
  };
}

function receiptInsight(item, total, format, period) {
  if (!item || !total || item.cents / total < 0.4) return null;
  return {
    key: 'receipt', tone: 'watch', title: 'One receipt accounts for a large share of operating income',
    summary: `One ${format(item.cents)} receipt accounted for ${percentage(item.cents, total)} of income ${period}. Check when it could recur.`,
    detail: `“${item.description}” brought in ${format(item.cents)} on ${dateLabel(item.date)}, or ${percentage(item.cents, total)} of operating income ${period}. Check whether a similar payment is expected before using this pace to cover new fixed costs.`,
    ...entryLink(item, 'income'),
  };
}

function exclusionsInsight(exclusions, from, to, format) {
  const { funding, transfer, excluded } = exclusions;
  const recorded = [funding, transfer, excluded].reduce((count, group) => count + group.count, 0);
  if (!recorded) return null;
  const movements = [
    funding.count && `funding and loan entries (${format(funding.income)} in and ${format(funding.expense)} out)`,
    transfer.count && `internal transfers (${format(transfer.income)} in and ${format(transfer.expense)} out)`,
    excluded.count && `other excluded entries (${format(excluded.income)} in and ${format(excluded.expense)} out)`,
  ].filter(Boolean);
  return {
    key: 'exclusions', tone: funding.income ? 'watch' : 'neutral', title: funding.income ? 'Funding inflows are separate from operating income' : 'Some cash movements are outside operating results',
    detail: `From ${dateRange(from, to)}, ${countLabel(recorded, 'transaction')} recorded ${new Intl.ListFormat('en').format(movements)}. They appear in the cash ledger and are excluded from operating income, expenses, and burn.`,
    ...ledger({ from, to,
      ...(movements.length === 1 && funding.count ? { category: 'Funding / Loan' } :
        movements.length === 1 && transfer.count ? { category: 'Internal transfers' } : {}) }, 'Review these cash movements'),
  };
}

function spanInsight(totals, from, to, format, title, key, tail = '') {
  const direction = totals.net > 0 ? 'surplus' : 'shortfall';
  return {
    key, tone: totals.net < 0 ? 'risk' : totals.net > 0 ? 'positive' : 'neutral', title,
    detail: `From ${dateRange(from, to)}, ${countLabel(totals.count, 'operating transaction')} recorded ${format(totals.income)} in income and ${format(totals.expense)} in expenses. The period ${totals.net ? `had a ${format(Math.abs(totals.net))} operating ${direction}` : 'broke even on operating cash flow'}.${tail}`,
    ...ledger({ from, to }, 'Review activity for this period'),
  };
}

function primarySuggestion(stats, options) {
  const scope = stats.insights?.scope;
  if (!scope?.count) return {
    key: 'empty', tone: 'neutral', title: 'Add transactions to see insights',
    summary: 'Import a bank statement or record a receipt or payment.',
    detail: 'Import a bank statement or enter a receipt or payment. BurnRate will use your recorded amounts, dates, and categories.',
    ...ledger({}, 'Open transactions'),
  };
  if (!scope.operating.count) return {
    key: 'no-operating', tone: 'watch', title: 'There is no recorded operating activity yet',
    summary: `Review the categories on ${countLabel(scope.count, 'transaction')} excluded from burn, or record operating activity.`,
    detail: `All ${countLabel(scope.count, 'transaction')} are categorized as funding, transfers, or other activity excluded from burn. Add operating receipts and costs, or review the categories on existing entries.`,
    ...ledger({}, 'Review transaction categories'),
  };
  return cashInsight(stats, options);
}

export function buildSuggestions(stats, { currency, detailed = false, canPlan = true, cashMinimum = 0 }) {
  const { insights } = stats;
  const options = { currency, canPlan, cashMinimum };
  const primary = primarySuggestion(stats, options);
  if (primary.key === 'empty') return [primary];
  const { scope, month, selected, repeated, exclusions } = insights;
  const format = (value) => money(value, currency);
  const currentStart = nextDate(stats.current.month);
  const group = detailed ? selected.expenses[0] : month.expenses[0];
  const category = categoryInsight(group, detailed ? selected.totals : month, detailed ? selected.start : currentStart,
    stats.asOf, format, detailed ? 'in the selected period' : 'this month');
  const receipt = receiptInsight(detailed ? selected.largestReceipt : month.receipt, detailed ? selected.totals.income : month.income,
    format, detailed ? 'in the selected period' : 'this month');
  const largest = selected.largestExpense;
  const largestPayment = detailed && largest && {
    key: 'payment', tone: 'neutral', title: 'The largest individual expense in this period',
    detail: `“${largest.description}” cost ${format(largest.cents)} on ${dateLabel(largest.date)} and was recorded under ${largest.category}. It accounts for ${percentage(largest.cents, selected.totals.expense)} of operating spend in the selected period. Check whether it will repeat before treating it as a monthly cost.`,
    ...entryLink(largest, 'expense'),
  };
  const completed = selected.months.filter(({ month: monthKey }) => monthKey < stats.current.month);
  const deficits = completed.filter(({ net }) => net < 0);
  const selectedTrend = detailed && selected.totals.count > 0 && spanInsight(selected.totals, selected.start, stats.asOf, format,
    'Operating results in the selected period', 'selected', completed.length ? ` Expenses exceeded income in ${deficits.length} of ${completed.length} completed months with operating activity.` : '');
  const allTime = scope.operating.count > 0 && (!detailed || scope.first < selected.start) &&
    spanInsight(scope.operating, scope.first, scope.last, format, 'Operating results across all recorded history', 'history');
  const periodActivity = detailed && !selected.totals.count && {
    key: 'empty-period', tone: 'watch', title: 'No operating entries in the selected period',
    detail: `No recorded operating income or expenses fall between ${dateRange(selected.start, stats.asOf)}. Findings about earlier transactions use the dates shown on each card.`,
    ...ledger({ from: selected.start, to: stats.asOf }),
  };
  const comparison = monthComparison(stats, format);
  const excluded = exclusionsInsight(detailed ? selected.exclusions : exclusions, detailed ? selected.start : currentStart, stats.asOf, format) ??
    exclusionsInsight(scope.exclusions, scope.first, scope.last, format);
  return (detailed ? [primary, selectedTrend, periodActivity, comparison, category, largestPayment, receipt,
    repeatedInsight(repeated, 'expense', format), repeatedInsight(repeated, 'income', format), excluded, targetInsight(stats, options), allTime] :
    [primary, comparison ?? category, comparison && category, receipt, excluded,
      targetInsight(stats, options), repeatedInsight(repeated, 'expense', format), allTime]).filter(Boolean);
}

export function buildOverviewSuggestions(stats, options) {
  return buildSuggestions(stats, options).filter(({ summary }) => summary).slice(0, 3);
}

const suggestionPriority = {
  cash: 0,
  'no-operating': 0,
  empty: 0,
  'empty-period': 1,
  comparison: 2,
  receipt: 3,
  category: 4,
  'repeat-expense': 5,
  'repeat-income': 6,
  payment: 7,
  target: 8,
  exclusions: 9,
  selected: 10,
  history: 11,
};

function priority({ key, tone }) {
  if (key === 'target' && tone === 'risk') return 1;
  if (key === 'exclusions' && tone === 'watch') return 3;
  if (key === 'comparison' && tone === 'neutral') return 9;
  return suggestionPriority[key] ?? 12;
}

export function prioritizeSuggestions(suggestions) {
  return [...suggestions].sort((a, b) => priority(a) - priority(b)).slice(0, 5);
}
