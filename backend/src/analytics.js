import { Entry } from './models.js';
import { categories } from '../../shared/constants.js';
import { businessDay, monthStart, nonOperatingCategories, project } from '../../shared/finance.js';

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

function cashPosition(company, totals) {
  const reconciledAsOf = company.cashAsOf?.toISOString().slice(0, 10) ?? null;
  const ledger = blank();
  const sinceClosing = blank();
  const transactionCategories = totals.map(({ _id, cents, count, later }) => {
    ledger[_id.type] += cents;
    sinceClosing[_id.type] += later;
    return { ..._id, cents, count };
  });
  const { income, expense } = sinceClosing;
  const netChange = income - expense;
  const reconciled = company.cashCents ?? 0;
  return {
    cash: { balance: reconciled + netChange, reconciled, reconciledAsOf, income, expense, netChange,
      ledger: { ...ledger, balance: ledger.income - ledger.expense } },
    transactionCategories,
  };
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

export async function summarize(company, months = 6, now = new Date(), includeLedger = false) {
  now = businessDay(company, now);
  const currentStart = monthStart(now);
  const rangeStart = monthStart(now, -(months - 1));
  const earliest = monthStart(now, -(Math.max(months, 4) - 1));
  const nextDay = nextUtcDay(now);
  const previousStart = monthStart(now, -1);
  const priorCutoff = new Date(Math.min(+currentStart, +previousStart + now.getUTCDate() * DAY));
  const afterClosing = company.cashAsOf ? { $gte: ['$date', nextUtcDay(company.cashAsOf)] } : true;

  const [stats] = await Entry.aggregate([
    { $match: { company: company._id, ...activeEntries, ...(!includeLedger && { date: { $lt: nextDay } }) } },
    ...(includeLedger ? [{ $sort: { date: -1, createdAt: -1, _id: -1 } }] : []),
    { $facet: {
      cash: [
        { $match: { date: { $lt: nextDay } } },
        { $group: { _id: { type: '$type', name: '$category' }, cents: { $sum: '$cents' }, count: { $sum: 1 },
          later: { $sum: { $cond: [afterClosing, '$cents', 0] } } } },
      ],
      monthly: [
        { $match: { ...operatingEntries, date: { $gte: earliest, $lt: nextDay } } },
        { $group: {
          _id: { month: { $dateToString: { format: '%Y-%m', date: '$date' } }, type: '$type' },
          cents: { $sum: '$cents' }, count: { $sum: 1 },
        } },
      ],
      categories: [
        { $match: { ...operatingEntries, date: { $gte: rangeStart, $lt: nextDay }, type: 'expense' } },
        { $group: { _id: '$category', cents: { $sum: '$cents' },
          current: { $sum: { $cond: [{ $gte: ['$date', currentStart] }, '$cents', 0] } } } },
      ],
      previous: [
        { $match: { ...operatingEntries, date: { $gte: previousStart, $lt: priorCutoff } } },
        { $group: { _id: '$type', cents: { $sum: '$cents' } } },
      ],
      earlier: [{ $match: { ...operatingEntries, date: { $lt: monthStart(now, -3) } } }, { $limit: 1 }, { $project: { _id: 1 } }],
      ...(includeLedger && { recentEntries: [{ $limit: 5 }, { $project: {
        description: 1, category: 1, date: 1, type: 1, cents: 1, notes: 1, excludeFromBurn: 1, createdBy: 1, updatedBy: 1,
      } }] }),
    } },
  ]);
  const { cash, transactionCategories } = cashPosition(company, stats.cash);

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

  const completed = [-3, -2, -1].map(monthAt);
  const first = completed.findIndex((period) => period.count > 0);
  const history = stats.earlier.length ? completed : first >= 0 ? completed.slice(first) : [];
  const provisional = first < 0 && current.count > 0;
  const pace = (monthStart(now, 1) - currentStart) / DAY / now.getUTCDate();
  const estimate = provisional ? { income: Math.round(current.income * pace), expense: Math.round(current.expense * pace) } : baseline(history);
  const forecast = project(cash.balance, estimate, now);
  const target = { months: company.threshold, gap: forecast.months === null ? null : forecast.months - company.threshold };
  return {
    asOf: now.toISOString().slice(0, 10),
    cash,
    transactionCategories,
    recentEntries: stats.recentEntries,
    current,
    previous,
    trend: Array.from({ length: months }, (_, index) => monthAt(index - months + 1)),
    categories: categories.map((category) => ({
      ...category, cents: stats.categories.find((row) => row._id === category.name)?.current ?? 0,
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
