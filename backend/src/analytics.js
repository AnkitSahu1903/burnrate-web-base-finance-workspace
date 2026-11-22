import { Entry } from './models.js';
import { categories } from '../../shared/constants.js';

const DAY = 86_400_000;
export const monthStart = (date, offset = 0) => new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + offset, 1));
const key = (date) => date.toISOString().slice(0, 7);
const blank = () => ({ expense: 0, income: 0 });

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
  const months = cash === 0 ? 0 : net > 0 ? cash / net : null;
  const days = months === null ? null : Math.round(months * 30.4375);
  const depletion = days !== null && days <= 36525 ? new Date(+now + days * DAY).toISOString().slice(0, 10) : null;
  return {
    ...estimate, net, months, depletion,
    status: months === null ? 'cash-positive' : months === 0 ? 'depleted' : 'projected',
  };
}

function alertsFor(company, forecast, current, history) {
  const alerts = [];
  if (forecast.months !== null && forecast.months < company.threshold) {
    alerts.push({
      id: 'runway', level: 'critical', title: 'Runway below your threshold',
      message: `Projected runway is ${forecast.months.toFixed(1)} months. Your threshold is ${company.threshold} months.`,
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
  const nextDay = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1));
  const previousStart = monthStart(now, -1);
  const priorCutoff = new Date(Math.min(+currentStart, +previousStart + now.getUTCDate() * DAY));

  const [stats] = await Entry.aggregate([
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
  ]);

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
  const hadEarlierActivity = await Entry.exists({ company: company._id, date: { $lt: monthStart(now, -3) } });
  const history = hadEarlierActivity ? completed : first >= 0 ? completed.slice(first) : [];
  const estimate = baseline(history);
  const forecast = project(company.cashCents, estimate, now);
  return {
    asOf: now.toISOString().slice(0, 10),
    current,
    previous,
    trend: Array.from({ length: months }, (_, index) => monthAt(index - months + 1)),
    categories: categories.map((category) => ({
      ...category, cents: stats.categories.find((row) => row._id === category.name)?.cents ?? 0,
    })).filter((category) => category.cents > 0).sort((a, b) => b.cents - a.cents),
    forecast: { ...forecast, historyMonths: history.length },
    scenarios: [15, 0, -15].map((change) => ({
      change,
      ...project(company.cashCents, estimate && { income: estimate.income, expense: Math.round(estimate.expense * (1 + change / 100)) }, now),
    })),
    alerts: alertsFor(company, forecast, current, history),
  };
}
