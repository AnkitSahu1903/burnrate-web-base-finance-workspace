import { fundingCategory, monthStart, transferCategory } from '../../shared/finance.js';

const dateKey = (date) => date.toISOString().slice(0, 10);
const blank = () => ({ income: 0, expense: 0, count: 0 });
const operating = (row) => row._id.kind === 'operating';
const sum = (rows) => {
  const totals = blank();
  for (const { _id: { type }, cents, count } of rows) {
    totals[type] += cents;
    totals.count += count;
  }
  return { ...totals, net: totals.income - totals.expense };
};

export function transactionInsightFacets(today, tomorrow, months, fiscalStart) {
  const previous = monthStart(today, -1);
  const previousDays = new Date(+monthStart(today) - 86_400_000).getUTCDate();
  const comparableDay = Math.min(today.getUTCDate(), previousDays);
  const current = monthStart(today);
  const inReviewWindow = { $gte: ['$date', monthStart(today, -Math.max(3, months - 1))] };
  const throughDay = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), comparableDay, 23, 59, 59, 999));
  const priorThrough = new Date(Date.UTC(previous.getUTCFullYear(), previous.getUTCMonth(), comparableDay, 23, 59, 59, 999));
  const comparable = { $or: [
    { $and: [{ $gte: ['$date', current] }, { $lte: ['$date', throughDay] }] },
    { $and: [{ $gte: ['$date', previous] }, { $lte: ['$date', priorThrough] }] },
  ] };
  const repeatPipeline = (type, limit) => [
    { $match: { type, date: { $gte: fiscalStart > monthStart(today, -3) ? fiscalStart : monthStart(today, -3), $lt: current },
      excludeFromBurn: { $ne: true }, category: { $nin: [fundingCategory, transferCategory] } } },
    { $group: {
      _id: { description: { $toLower: { $trim: { input: '$description' } } }, type: '$type', category: '$category',
        month: { $dateToString: { format: '%Y-%m', date: '$date' } } },
      cents: { $sum: '$cents' }, first: { $min: '$date' }, last: { $max: '$date' }, description: { $min: '$description' },
    } },
    { $group: {
      _id: { description: '$_id.description', type: '$_id.type', category: '$_id.category' },
      months: { $sum: 1 }, total: { $sum: '$cents' }, first: { $min: '$first' }, last: { $max: '$last' },
      min: { $min: '$cents' }, max: { $max: '$cents' }, description: { $min: '$description' },
    } },
    { $match: { months: 3 } },
    { $sort: { total: -1, '_id.description': 1, '_id.type': 1, '_id.category': 1 } },
    { $limit: limit },
  ];
  return {
    insightMonths: [
      { $match: { date: { $lt: tomorrow, ...(fiscalStart && { $gte: fiscalStart }) } } },
      { $group: {
        _id: {
          month: { $cond: [inReviewWindow, { $dateToString: { format: '%Y-%m', date: '$date' } }, ''] },
          category: { $cond: [inReviewWindow, '$category', ''] },
          type: '$type',
          kind: { $switch: { branches: [
            { case: { $eq: ['$category', fundingCategory] }, then: 'funding' },
            { case: { $eq: ['$category', transferCategory] }, then: 'transfer' },
            { case: { $eq: ['$excludeFromBurn', true] }, then: 'excluded' },
          ], default: 'operating' } },
        },
        count: { $sum: 1 }, cents: { $sum: '$cents' }, first: { $min: '$date' }, last: { $max: '$date' },
        comparableCents: { $sum: { $cond: [comparable, '$cents', 0] } },
        comparableCount: { $sum: { $cond: [comparable, 1, 0] } },
        // The object is ordered by amount first, then date and ID for a stable tie break.
        largest: { $max: { $cond: [inReviewWindow, { cents: '$cents', date: '$date', id: '$_id', description: '$description' }, null] } },
      } },
    ],
    insightRepeatedExpenses: repeatPipeline('expense', 3),
    insightRepeatedIncome: repeatPipeline('income', 2),
  };
}

function categoryStats(rows, type) {
  const categories = new Map();
  for (const { _id, cents, count } of rows) {
    if (_id.type !== type) continue;
    const group = categories.get(_id.category) ?? { name: _id.category, cents: 0, count: 0 };
    group.cents += cents;
    group.count += count;
    categories.set(_id.category, group);
  }
  return [...categories.values()].sort((a, b) => b.cents - a.cents || a.name.localeCompare(b.name));
}

function largest(rows, type) {
  const top = rows.reduce((best, row) => {
    if (row._id.type !== type) return best;
    const item = row.largest;
    if (!best || item.cents > best.cents || item.cents === best.cents && item.date > best.date) {
      return { ...item, category: row._id.category };
    }
    return best;
  }, null);
  return top && { ...top, id: String(top.id), date: dateKey(top.date) };
}

const comparableRows = (rows, month) => rows.filter((row) => row._id.month === month && row.comparableCount)
  .map((row) => ({ ...row, count: row.comparableCount, cents: row.comparableCents }));

export function transactionInsights(rows, repeats, today, months, fiscalStart) {
  let first;
  let last;
  let count = 0;
  for (const row of rows) {
    if (!first || row.first < first) first = row.first;
    if (!last || row.last > last) last = row.last;
    count += row.count;
  }
  const recorded = rows.filter(operating);
  const current = dateKey(today).slice(0, 7);
  const previous = dateKey(monthStart(today, -1)).slice(0, 7);
  const recentMonths = [-3, -2, -1].filter((offset) => !fiscalStart || monthStart(today, offset) >= fiscalStart).map((offset) => {
    const month = dateKey(monthStart(today, offset)).slice(0, 7);
    return { month, ...sum(recorded.filter((row) => row._id.month === month)) };
  });
  const start = dateKey(monthStart(today, 1 - months));
  const range = recorded.filter((row) => row._id.month >= start.slice(0, 7));
  const currentRows = recorded.filter((row) => row._id.month === current);
  const currentSide = comparableRows(recorded, current);
  const previousSide = comparableRows(recorded, previous);
  const selectedMonths = [...new Set(range.map(({ _id }) => _id.month))].sort().map((month) => ({
    month, ...sum(range.filter((row) => row._id.month === month)),
  }));
  const exclusions = (startingMonth) => {
    const withoutOperations = rows.filter((row) => row._id.month >= startingMonth && !operating(row));
    return Object.fromEntries(['funding', 'transfer', 'excluded'].map((kind) => [
      kind, sum(withoutOperations.filter((row) => row._id.kind === kind)),
    ]));
  };
  const throughDay = Math.min(today.getUTCDate(), new Date(+monthStart(today) - 86_400_000).getUTCDate());

  return {
    scope: { count, first: first ? dateKey(first) : null, last: last ? dateKey(last) : null,
      operating: sum(recorded), exclusions: exclusions('') },
    recentMonths,
    month: { ...sum(currentRows), expenses: categoryStats(currentRows, 'expense'), receipt: largest(currentRows, 'income') },
    comparable: {
      day: throughDay,
      current: { ...sum(currentSide), expenses: categoryStats(currentSide, 'expense') },
      previous: { ...sum(previousSide), expenses: categoryStats(previousSide, 'expense') },
    },
    selected: {
      start, totals: sum(range), months: selectedMonths,
      exclusions: exclusions(start.slice(0, 7)), expenses: categoryStats(range, 'expense'), largestExpense: largest(range, 'expense'), largestReceipt: largest(range, 'income'),
    },
    exclusions: exclusions(current),
    repeated: repeats.map(({ _id, description, total, first, last, min, max }) =>
      ({ type: _id.type, category: _id.category, description, total, first: dateKey(first), last: dateKey(last), min, max })),
  };
}
