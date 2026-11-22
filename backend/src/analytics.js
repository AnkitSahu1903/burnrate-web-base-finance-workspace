import { Entry } from './models.js';
import { categories } from '../../shared/constants.js';

const DAY = 86_400_000;
export const monthStart = (date, offset = 0) => new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + offset, 1));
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

export function project(cash, estimate, now) {
  if (!estimate) return { months: null, depletion: null, expense: null, income: null, net: null, status: 'insufficient' };
  const net = estimate.expense - estimate.income;
  const months = net > 0 ? Math.max(cash, 0) / net : null;
  const days = months === null ? null : Math.round(months * 30.4375);
  const depletion = days !== null && days <= 36525 ? new Date(+now + days * DAY).toISOString().slice(0, 10) : null;
  return {
    ...estimate, net, months, depletion,
    status: net < 0 ? 'cash-positive' : net === 0 ? 'balanced' : months === 0 ? 'depleted' : 'projected',
  };
}

async function cashPosition(company, cutoff) {
  const reconciledAsOf = company.cashAsOf?.toISOString().slice(0, 10) ?? null;
  const date = { $lt: cutoff };
  if (company.cashAsOf) date.$gte = nextUtcDay(company.cashAsOf);
  const totals = await Entry.aggregate([
    { $match: { company: company._id, date } },
    { $group: { _id: '$type', cents: { $sum: '$cents' } } },
  ]);
  const { expense, income } = Object.assign(blank(), Object.fromEntries(totals.map(({ _id, cents }) => [_id, cents])));
  const netChange = income - expense;
  return { balance: company.cashCents + netChange, reconciled: company.cashCents, reconciledAsOf, income, expense, netChange };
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

export async function summarize(company, months = 6, now = new Date()) {
  const currentStart = monthStart(now);
  const earliest = monthStart(now, -(Math.max(months, 4) - 1));
  const nextDay = nextUtcDay(now);
  const previousStart = monthStart(now, -1);
  const priorCutoff = new Date(Math.min(+currentStart, +previousStart + now.getUTCDate() * DAY));

  const [[stats], cash, hadEarlierActivity] = await Promise.all([Entry.aggregate([
    { $match: { company: company._id, date: { $gte: earliest, $lt: nextDay } } },
    { $facet: {
      monthly: [
        { $group: {
          _id: { month: { $dateToString: { format: '%Y-%m', date: '$date' } }, type: '$type' },
          cents: { $sum: '$cents' }, count: { $sum: 1 },
        } },
      ],
      categories: [
        { $match: { date: { $gte: currentStart }, type: 'expense' } },
        { $group: { _id: '$category', cents: { $sum: '$cents' } } },
      ],
      previous: [
        { $match: { date: { $gte: previousStart, $lt: priorCutoff } } },
        { $group: { _id: '$type', cents: { $sum: '$cents' } } },
      ],
    } },
  ]), cashPosition(company, nextDay), Entry.exists({ company: company._id, date: { $lt: monthStart(now, -3) } })]);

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
  const history = hadEarlierActivity ? completed : first >= 0 ? completed.slice(first) : [];
  const estimate = baseline(history);
  const forecast = project(cash.balance, estimate, now);
  const target = { months: company.threshold, gap: forecast.months === null ? null : forecast.months - company.threshold };
  return {
    asOf: now.toISOString().slice(0, 10),
    cash,
    current,
    previous,
    trend: Array.from({ length: months }, (_, index) => monthAt(index - months + 1)),
    categories: categories.map((category) => ({
      ...category, cents: stats.categories.find((row) => row._id === category.name)?.cents ?? 0,
    })).filter((category) => category.cents > 0).sort((a, b) => b.cents - a.cents),
    forecast: { ...forecast, historyMonths: history.length, target },
    scenarios: [15, 0, -15].map((change) => ({
      change,
      ...project(cash.balance, estimate && { income: estimate.income, expense: Math.round(estimate.expense * (1 + change / 100)) }, now),
    })),
    alerts: alertsFor(target, forecast, current, history),
  };
}
