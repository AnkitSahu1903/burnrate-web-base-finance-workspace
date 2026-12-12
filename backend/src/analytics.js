import { Entry } from './models.js';
import { transactionInsightFacets, transactionInsights } from './transaction-insights.js';
import { categoryColor } from '../../shared/transaction-category.js';
import { businessDay, countsInBurn, dateKey, fiscalPeriod, monthStart, nonOperatingCategories, project } from '../../shared/finance.js';

export { monthStart, project } from '../../shared/finance.js';
export const activeEntries = { deletedAt: null };
export const operatingEntries = { ...activeEntries, excludeFromBurn: { $ne: true }, category: { $nin: nonOperatingCategories } };

const DAY = 86_400_000;
const key = (date) => date.toISOString().slice(0, 7);
const blank = () => ({ expense: 0, income: 0 });
export const nextUtcDay = (date) => new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() + 1));

function baseline(months) {
  if (!months.length) return null;
  const totalWeight = months.length * (months.length + 1) / 2;
  return Object.fromEntries(['expense', 'income'].map((type) => [
    type, Math.round(months.reduce((sum, month, index) => sum + month[type] * (index + 1), 0) / totalWeight),
  ]));
}

export const workspaceCashAnchor = (company) => company.preferBankAccounts &&
  company.bankAccounts?.some(({ cashAsOf }) => cashAsOf) ? null : company.cashAsOf;

function cashPosition(company, totals) {
  const accounts = (company.bankAccounts ?? []).map(({ _id, name, cashAsOf, cashCents, currency, foreignClosing }) => ({
    id: String(_id), name, asOf: cashAsOf?.toISOString().slice(0, 10) ?? null, closing: cashCents ?? null,
    ...(foreignClosing && { currency, foreignClosing }),
  }));
  const confirmed = accounts.filter(({ asOf }) => asOf);
  const sources = confirmed.map(({ asOf }) => asOf).sort();
  const workspaceAnchor = workspaceCashAnchor(company);
  const reconciledAsOf = workspaceAnchor?.toISOString().slice(0, 10) ?? sources[0] ?? null;
  const ledger = blank();
  const sinceClosing = blank();
  let unassigned = 0;
  const transactionCategories = totals.map(({ _id, cents, count, later, withoutAccount }) => {
    ledger[_id.type] += cents;
    sinceClosing[_id.type] += later;
    unassigned += withoutAccount;
    return { ..._id, cents, count };
  });
  const { income, expense } = sinceClosing;
  const netChange = income - expense;
  const reconciled = workspaceAnchor || !confirmed.length ? company.cashCents ?? 0 : confirmed.reduce((sum, { closing }) => sum + closing, 0);
  const source = workspaceAnchor ? 'workspace' : confirmed.length ? 'accounts' : 'ledger';
  return {
    cash: { balance: reconciled + netChange, reconciled, reconciledAsOf, income, expense, netChange, source, accounts, unassigned, minimum: company.cashMinimum ?? 0,
      ledger: { ...ledger, balance: ledger.income - ledger.expense } },
    transactionCategories,
  };
}

function historyEstimate(now, completed, current, earlier) {
  const first = completed.findIndex((period) => period.count > 0);
  const history = earlier ? completed : first >= 0 ? completed.slice(first) : [];
  const provisional = first < 0 && current.count > 0;
  const pace = (monthStart(now, 1) - monthStart(now)) / DAY / now.getUTCDate();
  const estimate = provisional ? { income: Math.round(current.income * pace), expense: Math.round(current.expense * pace) } : baseline(history);
  return { history, provisional, estimate };
}

export function forecastWithEntries(stats, company, account, entries) {
  const now = new Date(stats.asOf);
  const { completed, earlier, fiscalStart } = stats.forecastInputs;
  const months = [...completed, stats.current].map((month) => ({ ...month }));
  const byMonth = new Map(months.map((month) => [month.month, month]));
  const anchor = workspaceCashAnchor(company) ?? account.cashAsOf;
  const accountCovered = stats.cash.source !== 'accounts' || Boolean(account.cashAsOf);
  let cash = stats.cash.balance;
  let priorHistory = earlier;
  for (const entry of entries) {
    if (accountCovered && (!anchor || entry.date > anchor)) cash += entry.type === 'income' ? entry.cents : -entry.cents;
    if (!countsInBurn(entry)) continue;
    const month = byMonth.get(key(entry.date));
    if (month) {
      month[entry.type] += entry.cents;
      month.count++;
    } else if (entry.date < monthStart(now, -3) && (!fiscalStart || dateKey(entry.date) >= fiscalStart)) priorHistory = true;
  }
  const { estimate } = historyEstimate(now, months.slice(0, -1), months.at(-1), priorHistory);
  return { cash, ...project(cash, estimate, now) };
}

function alertsFor(target, forecast, current, history) {
  const alerts = [];
  if (target.gap !== null && target.gap < 0) {
    alerts.push({
      id: 'runway', level: 'critical', title: 'Runway below your threshold',
      message: `Projected runway is ${forecast.months.toFixed(1)} months, ${(-target.gap).toFixed(1)} below your ${target.months}-month threshold.`,
    });
  }
  if (history.length >= 3) {
    const typical = baseline(history).expense;
    if (typical && current.expense > typical * 1.25) {
      alerts.push({
        id: 'spend', level: 'warning', title: 'Spending is above its recent baseline',
        message: `This month’s expenses are already ${Math.round((current.expense / typical - 1) * 100)}% above the weighted average of the last ${history.length} completed months.`,
      });
    }
  }
  return alerts;
}

export async function summarize(company, months = 6, now = new Date(), includeLedger = false, includeForecastInputs = false, fiscal = null) {
  const today = businessDay(company, now);
  now = fiscal?.day ?? today;
  if (fiscal) {
    months = Math.min(months, fiscal.months);
    if (+now < +today) {
      company = {
        ...company,
        ...(company.cashAsOf > now && { cashAsOf: null, cashCents: 0 }),
        bankAccounts: company.bankAccounts?.map((account) =>
          account.cashAsOf > now ? { ...account, cashAsOf: null, cashCents: null } : account),
      };
    }
  }
  const currentStart = monthStart(now);
  const rangeStart = monthStart(now, -(months - 1));
  const earliest = fiscal?.start ?? monthStart(now, -(Math.max(months, 4) - 1));
  const nextDay = nextUtcDay(now);
  const previousStart = monthStart(now, -1);
  const priorCutoff = new Date(Math.min(+currentStart, +previousStart + now.getUTCDate() * DAY));
  const accountCutoffs = (company.bankAccounts ?? []).filter((account) => account.cashAsOf).map((account) => ({
    case: { $eq: ['$bankAccount', account._id] }, then: { $gte: ['$date', nextUtcDay(account.cashAsOf)] },
  }));
  const workspaceAnchor = workspaceCashAnchor(company);
  const afterClosing = workspaceAnchor ? { $gte: ['$date', nextUtcDay(workspaceAnchor)] } :
    accountCutoffs.length ? { $switch: { branches: accountCutoffs, default: false } } : true;

  const [stats] = await Entry.aggregate([
    { $match: { company: company._id, ...activeEntries, ...(!includeLedger && { date: { $lt: nextDay } }) } },
    ...(includeLedger ? [{ $sort: { date: -1, createdAt: -1, _id: -1 } }] : []),
    { $facet: {
      cash: [
        { $match: { date: { $lt: nextDay } } },
        { $group: { _id: { type: '$type', name: '$category' }, cents: { $sum: '$cents' }, count: { $sum: 1 },
          ...(fiscal && {
            periodCents: { $sum: { $cond: [{ $gte: ['$date', fiscal.start] }, '$cents', 0] } },
            periodCount: { $sum: { $cond: [{ $gte: ['$date', fiscal.start] }, 1, 0] } },
          }),
          later: { $sum: { $cond: [afterClosing, '$cents', 0] } },
          withoutAccount: { $sum: { $cond: [{ $eq: [{ $ifNull: ['$bankAccount', null] }, null] }, 1, 0] } } } },
      ],
      monthly: [
        { $match: { ...operatingEntries, date: { $gte: earliest, $lt: nextDay } } },
        { $group: {
          _id: { month: { $dateToString: { format: '%Y-%m', date: '$date' } }, type: '$type' },
          cents: { $sum: '$cents' }, count: { $sum: 1 },
        } },
      ],
      categories: [
        { $match: { ...operatingEntries, date: { $gte: fiscal?.start ?? rangeStart, $lt: nextDay }, type: 'expense' } },
        { $group: { _id: '$category', cents: { $sum: '$cents' },
          current: { $sum: { $cond: [{ $gte: ['$date', currentStart] }, '$cents', 0] } } } },
      ],
      previous: [
        { $match: { ...operatingEntries, date: { $gte: fiscal?.start > previousStart ? fiscal.start : previousStart, $lt: priorCutoff } } },
        { $group: { _id: '$type', cents: { $sum: '$cents' } } },
      ],
      earlier: [{ $match: { ...operatingEntries, date: { $lt: monthStart(now, -3), ...(fiscal && { $gte: fiscal.start }) } } }, { $limit: 1 }, { $project: { _id: 1 } }],
      ...(includeLedger && { ...transactionInsightFacets(now, nextDay, months, fiscal?.start),
        ...(fiscal && { firstEntry: [{ $sort: { date: 1 } }, { $limit: 1 }, { $project: { date: 1 } }] }),
        recentEntries: [...(fiscal ? [{ $match: { date: { $gte: fiscal.start, $lt: nextDay } } }] : []), { $limit: 5 }, { $project: {
        description: 1, category: 1, date: 1, type: 1, cents: 1, notes: 1, excludeFromBurn: 1, bankAccount: 1, foreignAmount: 1, createdBy: 1, updatedBy: 1,
      } }] }),
    } },
  ]);
  const { cash, transactionCategories } = cashPosition(company, stats.cash);

  const periodMovement = fiscal ? stats.cash.filter(({ periodCount }) => periodCount > 0)
    .map(({ _id, periodCents, periodCount }) => ({ ..._id, cents: periodCents, count: periodCount })) : transactionCategories;
  if (fiscal) {
    const totals = blank();
    for (const { type, cents } of periodMovement) totals[type] += cents;
    cash.ledger = { ...totals, balance: totals.income - totals.expense };
  }

  const byMonth = new Map();
  for (const row of stats.monthly) {
    const bucket = byMonth.get(row._id.month) ?? { ...blank(), count: 0 };
    bucket[row._id.type] = row.cents;
    bucket.count += row.count;
    byMonth.set(row._id.month, bucket);
  }
  const monthAt = (offset) => {
    const date = monthStart(now, offset);
    const values = byMonth.get(key(date)) ?? { ...blank(), count: 0 };
    return { month: key(date), ...values, net: values.expense - values.income };
  };
  const current = monthAt(0);
  const previous = Object.assign(blank(), Object.fromEntries(stats.previous.map((row) => [row._id, row.cents])));
  previous.net = previous.expense - previous.income;

  const completed = [-3, -2, -1].filter((offset) => !fiscal || monthStart(now, offset) >= fiscal.start).map(monthAt);
  const earlier = Boolean(stats.earlier.length);
  const { history, provisional, estimate } = historyEstimate(now, completed, current, earlier);
  const forecast = project(cash.balance, estimate, now);
  const target = { months: company.threshold, gap: forecast.months === null ? null : forecast.months - company.threshold };
  return {
    asOf: now.toISOString().slice(0, 10),
    ...(includeForecastInputs && { forecastInputs: { completed, earlier, ...(fiscal && { fiscalStart: dateKey(fiscal.start) }) } }),
    ...(fiscal && { fiscalYear: { year: fiscal.year, start: dateKey(fiscal.start), end: dateKey(fiscal.end),
      months: fiscal.months, firstEntry: stats.firstEntry?.length ? dateKey(stats.firstEntry[0].date) : null },
    fiscalTotals: [...byMonth.values()].reduce((totals, month) => ({
      expense: totals.expense + month.expense, income: totals.income + month.income, count: totals.count + month.count,
    }), { ...blank(), count: 0 }) }),
    cash,
    transactionCategories: periodMovement,
    ...(includeLedger && { insights: transactionInsights(stats.insightMonths, [...stats.insightRepeatedExpenses, ...stats.insightRepeatedIncome], now, months, fiscal?.start) }),
    recentEntries: stats.recentEntries,
    current,
    previous,
    trend: Array.from({ length: months }, (_, index) => monthAt(index - months + 1)),
    categories: stats.categories.map(({ _id: name, current, cents }) => ({
      name, color: categoryColor(name), cents: fiscal ? cents : current,
    })).filter((category) => category.cents > 0).sort((a, b) => b.cents - a.cents),
    periodExpenses: stats.categories.map(({ _id, cents }) => ({ name: _id, cents }))
      .sort((a, b) => b.cents - a.cents || a.name.localeCompare(b.name)),
    forecast: { ...forecast, historyMonths: provisional ? 0 : history.length, provisional, target },
    scenarios: [15, 0, -15].map((change) => ({
      change,
      ...project(cash.balance, estimate && { income: estimate.income, expense: Math.round(estimate.expense * (1 + change / 100)) }, now),
    })),
    alerts: alertsFor(target, forecast, current, history),
  };
}

export function summarizeCurrentFiscalYear(company, months = 3, now = new Date(), includeForecastInputs = false, includeLedger = false) {
  return summarize(company, months, now, includeLedger, includeForecastInputs, fiscalPeriod(businessDay(company, now)));
}

export async function summarizeQuarters(company, count, now = new Date(), fiscal = null) {
  const day = fiscal?.day ?? businessDay(company, now);
  if (fiscal) count = Math.min(count, Math.ceil(fiscal.months / 3));
  const currentStart = monthStart(day, -(day.getUTCMonth() % 3));
  const firstStart = monthStart(currentStart, -3 * (count - 1));
  const quarters = new Map();
  for (let index = 0; index < count; index++) {
    const start = monthStart(firstStart, index * 3);
    const lastDay = new Date(+monthStart(start, 3) - DAY);
    const partial = lastDay > day;
    const date = start.toISOString().slice(0, 10);
    quarters.set(date, {
      start: date, end: (partial ? day : lastDay).toISOString().slice(0, 10), partial,
      ...blank(), categories: [], transactionCategories: [],
    });
  }
  const byCategory = { $group: {
    _id: { start: { $dateTrunc: { date: '$date', unit: 'quarter' } }, type: '$type', name: '$category' },
    cents: { $sum: '$cents' }, count: { $sum: 1 },
  } };
  const [groups] = await Entry.aggregate([
    { $match: { company: company._id, ...activeEntries, date: { $gte: firstStart, $lt: nextUtcDay(day) } } },
    { $facet: { cash: [byCategory], operating: [{ $match: operatingEntries }, byCategory] } },
  ]);
  for (const { _id: { start, type, name }, cents, count } of groups.cash) {
    quarters.get(start.toISOString().slice(0, 10)).transactionCategories.push({ type, name, cents, count });
  }
  for (const { _id: { start, type, name }, cents } of groups.operating) {
    const quarter = quarters.get(start.toISOString().slice(0, 10));
    quarter[type] += cents;
    if (type === 'expense') {
      const color = categoryColor(name);
      quarter.categories.push({ name, color, cents });
    }
  }
  for (const quarter of quarters.values()) {
    quarter.categories.sort((a, b) => b.cents - a.cents || a.name.localeCompare(b.name));
  }
  return { quarters: [...quarters.values()] };
}
