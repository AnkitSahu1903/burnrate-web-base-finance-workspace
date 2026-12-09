import { activeEntries } from './analytics.js';
import { comparableSpending } from './finance-inbox.js';
import { Entry } from './models.js';
import { applyScenario, shiftDay, weeklyForecast } from '../../shared/planning.js';
import { choice, dateValue, HttpError, string } from './validation.js';

import { decisionNames } from '../../shared/cash-decisions.js';

export async function guidedScenario(input, plan, validate, company) {
  const template = choice(input?.template, Object.keys(decisionNames), 'decision');
  const name = string(input.name || decisionNames[template], 'Decision name', 70);
  const scheduled = template === 'late' || template === 'cut';
  if (!scheduled) {
    const date = shiftDay(dateValue(input.date));
    if (date < plan.asOf || date > plan.through) throw new HttpError(400, 'Choose a start date inside the next 13 weeks.');
    return validate({ name, changes: [{ action: 'add', description: name, type: 'expense', amount: input.amount,
      date, repeat: template === 'hire' ? 'monthly' : 'once' }] }, company);
  }
  const options = plan.forecast.weeks.flatMap(({ items }) => items);
  const original = options.find(({ id, due }) => id === input.payment && due === input.occurrence);
  if (!original || original.type !== (template === 'late' ? 'income' : 'expense')) throw new HttpError(400, 'Choose an outstanding payment from the cash plan.');
  const target = { payment: original.id, occurrence: original.due };
  if (template === 'late') {
    const delay = Number(input.delay);
    if (!Number.isInteger(delay) || delay < 1 || delay > 90) throw new HttpError(400, 'Enter a delay from 1 to 90 days.');
    return validate({ name, changes: [{ ...target, action: 'move', date: shiftDay(original.date, delay) }] }, company);
  }
  const amount = input.amount;
  const changes = [{ ...target, action: 'omit' }];
  if (Number(amount) > 0) {
    changes.push({ action: 'add', description: original.description, type: 'expense', repeat: 'once', amount, date: original.date });
  } else if (amount !== '0' && amount !== '0.00' && amount !== '0.0') {
    throw new HttpError(400, 'Enter the lower payment amount, or zero to skip the payment.');
  }
  const scenario = await validate({ name, changes }, company);
  if ((scenario.changes[1]?.cents ?? 0) >= original.cents) throw new HttpError(400, 'Enter an amount below the scheduled expense.');
  return scenario;
}

function financeLimitations(plan, includeSchedule = false) {
  const { cash } = plan.stats;
  const notes = [];
  if (!cash.reconciledAsOf) notes.push('Cash is estimated from the ledger. Confirm a closing balance for a stronger starting point.');
  else if (cash.reconciledAsOf < shiftDay(plan.asOf, -14)) notes.push(`The latest confirmed cash balance is from ${cash.reconciledAsOf}.`);
  if (cash.source === 'accounts' && (cash.unassigned || cash.accounts.some(({ asOf }) => !asOf))) {
    notes.push('Confirmed account cash excludes unassigned rows and balances from unconfirmed accounts.');
  }
  if (includeSchedule) notes.push('The weekly plan includes the scheduled receipts and payments you entered. Unscheduled commitments, taxes and other cash movements can change the result.');
  return notes;
}

export function previewDecision(plan, scenario) {
  return {
    name: scenario.name, forecast: scenario.forecast, runway: scenario.runway, changes: scenario.changes,
    baseline: { lowest: plan.forecast.lowest, firstBelow: plan.forecast.firstBelow, months: plan.stats.forecast.months },
    asOf: plan.asOf, through: plan.through, minimum: plan.minimum, notes: financeLimitations(plan, true),
  };
}

async function cashMovement(company, plan) {
  const from = shiftDay(plan.asOf, -29);
  const match = { company: company._id, ...activeEntries, date: { $gte: dateValue(from), $lte: dateValue(plan.asOf) } };
  const [result] = await Entry.aggregate([{ $match: match }, { $facet: {
    totals: [{ $group: { _id: '$type', cents: { $sum: '$cents' }, count: { $sum: 1 } } }],
    evidence: [{ $sort: { cents: -1, date: -1, _id: 1 } }, { $limit: 5 },
      { $project: { description: 1, type: 1, cents: 1, date: 1 } }],
  } }]);
  const totals = Object.fromEntries(result.totals.map(({ _id, cents }) => [_id, cents]));
  return { kind: 'cash', from, income: totals.income ?? 0, expense: totals.expense ?? 0,
    count: result.totals.reduce((count, row) => count + row.count, 0),
    evidence: result.evidence.map(({ _id, ...entry }) => ({ ...entry, id: String(_id), date: shiftDay(entry.date) })),
    notes: [...financeLimitations(plan), 'This is gross recorded movement across the ledger, including financing and transfers. It can differ from the change in reconciled account cash.'] };
}

function deferrals(plan) {
  const items = plan.forecast.weeks.flatMap((week) => week.items);
  const input = { cash: plan.stats.cash.balance, asOf: plan.asOf, minimum: plan.minimum };
  const candidates = items.filter(({ type, date }) => type === 'expense' && date <= shiftDay(plan.asOf, 30));
  const results = candidates.map((item) => {
    const date = shiftDay(item.date, 14);
    const scenario = { changes: [{ action: 'move', payment: item.id, occurrence: item.due, date }] };
    const result = weeklyForecast({ ...input, items: applyScenario(items, scenario, plan.asOf, plan.through) });
    return { id: item.id, due: item.due, description: item.description, cents: item.cents, date,
      lowest: result.lowest, firstBelow: result.firstBelow, improvement: result.lowest - plan.forecast.lowest };
  }).filter(({ improvement }) => improvement > 0).sort((a, b) => b.improvement - a.improvement);
  return { kind: 'defer', candidatesChecked: candidates.length, options: results.slice(0, 5), lowest: plan.forecast.lowest,
    firstBelow: plan.forecast.firstBelow, minimum: plan.minimum,
    notes: [...financeLimitations(plan, true), 'Each option moves one outgoing payment by 14 days. Check the payment terms and agree any delay before relying on it.'] };
}

export async function answerCashQuestion(question, company, plan) {
  const input = string(question, 'Question', 250).toLowerCase();
  let answer;
  if (/\b(?:defer|postpone|buffer|shortfall|reschedule|delay a payment)\b/.test(input)) answer = deferrals(plan);
  else if (/\b(?:spend\w*|costs?|expenses?)\b/.test(input)) {
    answer = { kind: 'spending', ...comparableSpending(plan.stats),
      notes: ['The comparison uses the same number of days in each month and only operating expenses.',
        ...financeLimitations(plan)] };
  } else if (/\b(?:cash|balance|money)\b/.test(input) && /\b(?:why|went|go|fell|fall|down|drop|decline|change|lower|less|movement|moved)\b/.test(input)) {
    answer = await cashMovement(company, plan);
  } else answer = { kind: 'unsupported', notes: [] };
  return { ...answer, asOf: plan.asOf };
}
