import { project } from './finance.js';

export const DAY = 86_400_000;
export const shiftDay = (value, days = 0) => new Date(+new Date(value) + days * DAY).toISOString().slice(0, 10);
export const weekStart = (date) => shiftDay(date, -(new Date(date).getUTCDay() + 6) % 7);

function occurrenceDate(date, repeat, offset) {
  if (repeat === 'weekly') return shiftDay(date, offset * 7);
  const origin = new Date(date);
  const month = origin.getUTCMonth() + offset;
  const last = new Date(Date.UTC(origin.getUTCFullYear(), month + 1, 0)).getUTCDate();
  return shiftDay(new Date(Date.UTC(origin.getUTCFullYear(), month, Math.min(origin.getUTCDate(), last))));
}

export function scheduledPayments(payments, from, through) {
  return payments.flatMap((payment) => {
    const cleared = new Set(payment.cleared.filter(({ stale }) => !stale).map(({ date }) => date));
    const items = [];
    if (payment.repeat === 'once') {
      // Outstanding one-time items remain visible after their expected date.
      if (payment.date <= through && !cleared.has(payment.date)) {
        items.push({ ...payment, due: payment.date, date: payment.date < from ? from : payment.date });
      }
      return items;
    }
    const first = new Date(payment.date);
    const start = new Date(from);
    const elapsedMonths = (start.getUTCFullYear() - first.getUTCFullYear()) * 12 + start.getUTCMonth() - first.getUTCMonth();
    const elapsedWeeks = Math.floor((+start - +first) / (7 * DAY));
    const index = Math.max(0, payment.repeat === 'weekly' ? elapsedWeeks : elapsedMonths);
    for (let offset = index; ; offset++) {
      const date = occurrenceDate(payment.date, payment.repeat, offset);
      if (date > through) break;
      if (date >= from && !cleared.has(date)) items.push({ ...payment, due: date, date });
    }
    return items;
  });
}

export function applyScenario(items, scenario, from, through) {
  const changes = new Map((scenario?.changes ?? []).filter(({ action }) => action !== 'add')
    .map((item) => [`${item.payment}:${item.occurrence}`, item]));
  const adjusted = items.flatMap((item) => {
    const change = changes.get(`${item.id}:${item.due}`);
    if (!change) return [item];
    if (change.action === 'omit' || change.date > through) return [];
    return [{ ...item, date: change.date < from ? from : change.date, moved: true }];
  });
  const additions = (scenario?.changes ?? []).filter(({ action }) => action === 'add').map((item, index) => ({
    ...item, id: `scenario-${index}`, cleared: [], hypothetical: true,
  }));
  return [...adjusted, ...scheduledPayments(additions, from, through)];
}

export function weeklyForecast({ cash, asOf, minimum, items }) {
  let balance = cash;
  let lowest = cash;
  let firstBelow = cash < minimum ? asOf : null;
  let firstDepleted = cash <= 0 ? asOf : null;
  const start = weekStart(asOf);
  const weeks = Array.from({ length: 13 }, (_, index) => ({
    start: shiftDay(start, index * 7), end: shiftDay(start, index * 7 + 6), items: [], income: 0, expense: 0,
  }));
  for (const item of items.sort((a, b) => a.date.localeCompare(b.date) || a.type.localeCompare(b.type))) {
    const index = Math.floor((+new Date(item.date) - +new Date(start)) / (DAY * 7));
    const week = weeks[index];
    if (!week) continue;
    week[item.type] += item.cents;
    week.items.push(item);
  }
  for (const week of weeks) {
    week.opening = balance;
    // Assume receipts and payments dated on the same day have settled by its close.
    const days = new Map();
    for (const item of week.items) days.set(item.date, (days.get(item.date) ?? 0) + (item.type === 'income' ? item.cents : -item.cents));
    for (const [date, change] of days) {
      balance += change;
      lowest = Math.min(lowest, balance);
      if (!firstBelow && balance < minimum) firstBelow = date;
      if (!firstDepleted && balance <= 0) firstDepleted = date;
    }
    week.closing = balance;
  }
  return { weeks, lowest, firstBelow, firstDepleted, closing: balance };
}

export function scenarioRunway(cash, forecast, asOf, changes = []) {
  if (forecast.net === null) return forecast;
  const estimate = { income: forecast.income, expense: forecast.expense };
  for (const change of changes) {
    if (change.action !== 'add' || change.repeat === 'once') continue;
    // Recurring additions change steady-state burn. Dated one-off changes are shown on the cash calendar.
    estimate[change.type] += Math.round(change.cents * (change.repeat === 'weekly' ? 52 / 12 : 1));
  }
  return project(cash, estimate, new Date(asOf));
}
