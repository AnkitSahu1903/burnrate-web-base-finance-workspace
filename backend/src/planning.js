import { scanCompanies } from './database.js';
import { Company, Entry, ForecastSnapshot, PlannedPayment, SavedScenario } from './models.js';
import { activeEntries, summarizeCurrentFiscalYear } from './analytics.js';
import { businessDay } from '../../shared/finance.js';
import { applyScenario, scheduledPayments, scenarioRunway, shiftDay, weekStart, weeklyForecast } from '../../shared/planning.js';
import { cents, choice, dateValue, HttpError, string } from './validation.js';
import { scopedId } from './bank-reconciliation.js';
import { workspaceAccess } from './billing-access.js';

import { answerCashQuestion, guidedScenario, previewDecision } from './cash-guidance.js';
import { registerPaymentReview, reminderDays } from './payment-review.js';

const day = (date) => date?.toISOString().slice(0, 10) ?? null;
const missing = (label) => { throw new HttpError(404, `${label} not found.`); };
const invalid = (message) => { throw new HttpError(400, message); };
const modelVersion = 1;

function paymentFields(input) {
  return {
    description: string(input?.description, 'Payment description', 100),
    type: choice(input?.type, ['income', 'expense'], 'payment direction'),
    cents: cents(input?.amount),
    date: dateValue(input?.date),
    repeat: choice(input?.repeat, ['once', 'weekly', 'monthly'], 'recurrence'),
  };
}

function paymentRow({ _id, description, type, cents, date, repeat, sourceKey, reminderDays, cleared = [] }) {
  return { id: String(_id), description, type, cents, date: day(date), repeat, sourceKey, reminderDays: reminderDays ?? null,
    cleared: cleared.map((item) => ({ date: day(item.date), transaction: String(item.transaction), ...(item.stale && { stale: true }) })) };
}

function scenarioRow({ _id, name, changes }) {
  return { id: String(_id), name, changes: changes.map((item) => item.action === 'add' ? {
    action: 'add', description: item.description, type: item.type, cents: item.cents, date: day(item.date), repeat: item.repeat,
  } : {
    action: item.action, payment: String(item.payment), occurrence: day(item.occurrence), date: day(item.date),
  }) };
}

async function loadPayments(company) {
  const records = await PlannedPayment.find({ company: company._id }).sort({ date: 1, _id: 1 }).lean();
  const links = records.flatMap(({ cleared }) => cleared.map(({ transaction }) => transaction));
  const active = links.length ? await Entry.find({ company: company._id, _id: { $in: links }, ...activeEntries })
    .select('type cents').lean() : [];
  const actuals = new Map(active.map((entry) => [String(entry._id), entry]));
  return records.map((record) => paymentRow({ ...record, cleared: record.cleared.map((link) => {
    const entry = actuals.get(String(link.transaction));
    return { ...link, stale: entry?.type !== record.type || entry.cents !== record.cents };
  }) }));
}

async function scenarioFields(input, company) {
  const name = string(input?.name, 'Scenario name', 70);
  if (!Array.isArray(input?.changes) || !input.changes.length || input.changes.length > 25) invalid('Add 1–25 changes to the scenario.');
  const used = new Set();
  const changes = [];
  const payments = new Map((await loadPayments(company)).map((payment) => [payment.id, payment]));
  for (const item of input.changes) {
    const action = choice(item?.action, ['add', 'move', 'omit'], 'scenario change');
    if (action === 'add') {
      changes.push({ action, ...paymentFields(item) });
      continue;
    }
    const payment = scopedId(item.payment);
    const occurrence = dateValue(item.occurrence);
    const key = `${payment}:${day(occurrence)}`;
    if (used.has(key)) invalid('Change each scheduled occurrence once.');
    const current = payments.get(String(payment));
    if (!current) missing('Scheduled payment');
    const alreadyCleared = current.cleared.some((link) => link.date === day(occurrence) && !link.stale);
    const originallyScheduled = scheduledPayments([{ ...current, cleared: [] }], day(occurrence), day(occurrence))
      .some(({ due }) => due === day(occurrence));
    if (!originallyScheduled || alreadyCleared) invalid('Choose an outstanding payment occurrence.');
    used.add(key);
    changes.push({ action, payment, occurrence, ...(action === 'move' && { date: dateValue(item.date) }) });
  }
  return { name, changes };
}

export async function recordForecastSnapshot(company, stats, forecast) {
  if (stats.forecast.net === null) return;
  const week = dateValue(weekStart(stats.asOf));
  const update = {
    company: company._id, week, asOf: dateValue(stats.asOf), cash: stats.cash.balance,
    anchorDate: stats.cash.reconciledAsOf, source: stats.cash.source, income: stats.forecast.income,
    expense: stats.forecast.expense, months: stats.forecast.months, status: stats.forecast.status,
    provisional: stats.forecast.provisional, historyMonths: stats.forecast.historyMonths, lowest: forecast.lowest,
    forecastMinimum: company.cashMinimum ?? 0, firstBelow: forecast.firstBelow ? dateValue(forecast.firstBelow) : null,
    modelVersion, expiresAt: company.expiresAt,
  };
  try {
    await ForecastSnapshot.updateOne({ company: company._id, week }, { $setOnInsert: update }, { upsert: true });
  } catch (error) {
    if (error.code !== 11000) throw error;
  }
}

function planFor(company, stats, payments, scenarios = []) {
  const asOf = stats.asOf;
  const through = shiftDay(weekStart(asOf), 90);
  const minimum = company.cashMinimum ?? 0;
  const items = scheduledPayments(payments, asOf, through);
  const input = { cash: stats.cash.balance, asOf, minimum };
  const forecast = weeklyForecast({ ...input, items: [...items] });
  const variants = scenarios.map((scenario) => {
    const original = [...items];
    for (const move of scenario.changes) {
      if (move.action !== 'move' || move.date < asOf || move.date > through ||
          original.some(({ id, due }) => id === move.payment && due === move.occurrence)) continue;
      const payment = payments.find(({ id }) => id === move.payment);
      if (!payment) continue;
      const occurrence = scheduledPayments([payment], move.occurrence, move.occurrence).find(({ due }) => due === move.occurrence);
      if (occurrence) original.push(occurrence);
    }
    const adjusted = applyScenario(original, scenario, asOf, through).filter(({ date }) => date >= asOf && date <= through);
    const runway = scenarioRunway(input.cash, stats.forecast, asOf, scenario.changes);
    return { ...scenario, forecast: weeklyForecast({ ...input, items: adjusted }), runway };
  });
  return { minimum, asOf, through, forecast, variants };
}

async function planner(company, includeLedger = false) {
  const [stats, payments, scenarios] = await Promise.all([
    summarizeCurrentFiscalYear(company, 3, new Date(), false, includeLedger),
    loadPayments(company),
    SavedScenario.find({ company: company._id }).sort({ createdAt: 1 }).lean(),
  ]);
  return { stats, payments, ...planFor(company, stats, payments, scenarios.map(scenarioRow)) };
}

export async function runForecastSnapshots() {
  for await (const company of scanCompanies({ demo: { $ne: true }, $or: [
    { cashAsOf: { $ne: null } }, { 'bankAccounts.cashAsOf': { $type: 'date' } },
  ] })) {
    const week = dateValue(weekStart(businessDay(company)));
    if (await ForecastSnapshot.exists({ company: company._id, week })) continue;
    const access = await workspaceAccess(company);
    if (!access.allowed || !access.growth) continue;
    const [stats, payments] = await Promise.all([summarizeCurrentFiscalYear(company), loadPayments(company)]);
    const { forecast } = planFor(company, stats, payments);
    await recordForecastSnapshot(company, stats, forecast);
  }
}

export function startForecastSnapshots() {
  let running = false;
  const save = async () => {
    if (running) return;
    running = true;
    try { await runForecastSnapshots(); }
    catch (error) { console.error('Unable to save weekly forecast snapshots.', error.name); }
    finally { running = false; }
  };
  void save();
  setInterval(save, 60 * 60_000).unref();
}

function historyRow(snapshot) {
  return {
    week: day(snapshot.week), asOf: day(snapshot.asOf), cash: snapshot.cash, income: snapshot.income,
    expense: snapshot.expense, low: snapshot.lowest, minimum: snapshot.forecastMinimum,
    firstBelow: day(snapshot.firstBelow), months: snapshot.months ?? null, status: snapshot.status,
    anchorDate: snapshot.anchorDate, source: snapshot.source, provisional: snapshot.provisional,
    historyMonths: snapshot.historyMonths, modelVersion: snapshot.modelVersion,
  };
}

export function registerPlanningRoutes(api, { auth, growth, editor, wrap, changed, limit }) {
  const scope = (req) => ({ company: req.company._id, _id: scopedId(req.params.id) });
  const finish = (req, res, data, status = 200) => {
    changed(req.company._id);
    res.status(status).json(data);
  };

  registerPaymentReview(api, { auth, growth, editor, wrap, changed, planner: (company) => planner(company, true), paymentRow,
    externalLimit: limit(60_000, 15, (req) => String(req.user._id)) });

  api.post('/planning/decisions/preview', auth, growth, wrap(async (req, res) => {
    const plan = await planner(req.company);
    const fields = await guidedScenario(req.body, plan, scenarioFields, req.company);
    const scenario = scenarioRow({ ...fields, _id: '' });
    const { variants: [result] } = planFor(req.company, plan.stats, plan.payments, [scenario]);
    res.json(previewDecision(plan, result));
  }));

  api.post('/planning/decisions', auth, growth, editor, wrap(async (req, res) => {
    const plan = await planner(req.company);
    const fields = await guidedScenario(req.body, plan, scenarioFields, req.company);
    if (await SavedScenario.countDocuments({ company: req.company._id }) >= 12) invalid('This workspace can save up to 12 scenarios.');
    const saved = await SavedScenario.create({ company: req.company._id, expiresAt: req.company.expiresAt, ...fields });
    finish(req, res, scenarioRow(saved), 201);
  }));

  api.post('/planning/ask', auth, growth, wrap(async (req, res) => {
    const plan = await planner(req.company, true);
    res.json(await answerCashQuestion(req.body?.question, req.company, plan));
  }));

  api.get('/planning', auth, growth, wrap(async (req, res) => {
    const { stats, payments, ...plan } = await planner(req.company);
    if (req.user.role !== 'viewer') await recordForecastSnapshot(req.company, stats, plan.forecast);
    const snapshots = await ForecastSnapshot.find({ company: req.company._id }).sort({ week: -1 }).limit(13).lean();
    res.json({ ...plan, payments, baseline: stats.forecast, cash: stats.cash, history: snapshots.map(historyRow) });
  }));

  api.patch('/planning/minimum', auth, growth, editor, wrap(async (req, res) => {
    const cashMinimum = cents(req.body.amount, { allowZero: true, allowNegative: true });
    await Company.updateOne({ _id: req.company._id }, { $set: { cashMinimum } });
    finish(req, res, { minimum: cashMinimum });
  }));

  api.post('/planning/payments', auth, growth, editor, wrap(async (req, res) => {
    if (await PlannedPayment.countDocuments({ company: req.company._id }) >= 100) invalid('This workspace can schedule up to 100 items.');
    const saved = await PlannedPayment.create({ company: req.company._id, expiresAt: req.company.expiresAt,
      ...paymentFields(req.body), reminderDays: reminderDays(req.body.reminderDays) });
    finish(req, res, paymentRow(saved), 201);
  }));

  api.patch('/planning/payments/:id', auth, growth, editor, wrap(async (req, res) => {
    const fields = paymentFields(req.body);
    if (req.body.reminderDays !== undefined) fields.reminderDays = reminderDays(req.body.reminderDays);
    const previous = await PlannedPayment.findOne(scope(req)).lean();
    if (!previous) missing('Scheduled payment');
    if (previous.cleared.length && (fields.type !== previous.type || fields.cents !== previous.cents ||
      +fields.date !== +previous.date || fields.repeat !== previous.repeat)) {
      invalid('Unlink cleared occurrences before changing the schedule. To change future payments, add a new item.');
    }
    const saved = await PlannedPayment.findOneAndUpdate({ ...scope(req), updatedAt: previous.updatedAt }, { $set: fields }, { new: true });
    if (!saved) throw new HttpError(409, 'The scheduled payment changed. Reload and try again.');
    finish(req, res, paymentRow(saved));
  }));

  api.delete('/planning/payments/:id', auth, growth, editor, wrap(async (req, res) => {
    const payment = await PlannedPayment.findOneAndDelete(scope(req));
    if (!payment) missing('Scheduled payment');
    await SavedScenario.updateMany({ company: req.company._id, 'changes.payment': payment._id }, { $pull: { changes: { payment: payment._id } } });
    finish(req, res, { deleted: true });
  }));

  api.get('/planning/payments/:id/matches', auth, growth, editor, wrap(async (req, res) => {
    const intent = await PlannedPayment.findOne(scope(req)).lean();
    if (!intent) missing('Scheduled payment');
    const occurrence = dateValue(req.query.occurrence);
    const linked = await PlannedPayment.find({ company: req.company._id, 'cleared.transaction': { $exists: true } }).select('cleared').lean();
    const unavailable = linked.flatMap(({ cleared }) => cleared.map(({ transaction }) => transaction));
    const entries = await Entry.find({ company: req.company._id, ...activeEntries, _id: { $nin: unavailable },
      type: intent.type, cents: intent.cents,
      date: { $gte: dateValue(shiftDay(occurrence, -45)), $lte: dateValue(shiftDay(occurrence, 45)) },
    }).sort({ date: -1 }).limit(25).select('description date cents').lean();
    res.json({ matches: entries.map((entry) => ({ id: String(entry._id), description: entry.description, date: day(entry.date), cents: entry.cents })) });
  }));

  api.post('/planning/payments/:id/clear', auth, growth, editor, wrap(async (req, res) => {
    const occurrence = dateValue(req.body.occurrence);
    const payment = await PlannedPayment.findOne(scope(req)).lean();
    if (!payment) missing('Scheduled payment');
    const current = paymentRow(payment);
    if (!scheduledPayments([{ ...current, cleared: [] }], day(occurrence), day(occurrence)).some(({ due }) => due === day(occurrence))) {
      invalid('Choose a scheduled payment occurrence.');
    }
    const transaction = scopedId(req.body.transaction);
    if (!await Entry.exists({ _id: transaction, company: req.company._id, ...activeEntries, cents: payment.cents, type: payment.type })) {
      invalid('Choose a recorded transaction with the same amount and direction.');
    }
    if (await PlannedPayment.exists({ company: req.company._id, 'cleared.transaction': transaction })) {
      invalid('That transaction is already linked.');
    }
    let saved;
    try {
      saved = await PlannedPayment.findOneAndUpdate({ ...scope(req), updatedAt: payment.updatedAt, 'cleared.date': { $ne: occurrence } },
        { $push: { cleared: { date: occurrence, transaction } } }, { new: true });
    } catch (error) {
      if (error.code !== 11000) throw error;
    }
    if (!saved) throw new HttpError(409, 'The payment or transaction is already linked. Reload the planner.');
    finish(req, res, paymentRow(saved));
  }));

  api.delete('/planning/payments/:id/clear/:occurrence', auth, growth, editor, wrap(async (req, res) => {
    const saved = await PlannedPayment.findOneAndUpdate(scope(req), { $pull: { cleared: { date: dateValue(req.params.occurrence) } } }, { new: true });
    if (!saved) missing('Scheduled payment');
    finish(req, res, paymentRow(saved));
  }));

  api.post('/planning/scenarios', auth, growth, editor, wrap(async (req, res) => {
    if (await SavedScenario.countDocuments({ company: req.company._id }) >= 12) invalid('This workspace can save up to 12 scenarios.');
    const fields = await scenarioFields(req.body, req.company);
    const saved = await SavedScenario.create({ company: req.company._id, expiresAt: req.company.expiresAt, ...fields });
    finish(req, res, scenarioRow(saved), 201);
  }));

  api.patch('/planning/scenarios/:id', auth, growth, editor, wrap(async (req, res) => {
    const fields = await scenarioFields(req.body, req.company);
    const saved = await SavedScenario.findOneAndUpdate(scope(req), { $set: fields }, { new: true });
    if (!saved) missing('Scenario');
    finish(req, res, scenarioRow(saved));
  }));

  api.delete('/planning/scenarios/:id', auth, growth, editor, wrap(async (req, res) => {
    if (!(await SavedScenario.deleteOne(scope(req))).deletedCount) missing('Scenario');
    finish(req, res, { deleted: true });
  }));
}
