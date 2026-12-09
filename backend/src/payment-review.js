import { configuredPublicOrigin } from './app-origin.js';
import { parse } from 'csv-parse/sync';
import { digest, mailState, sendMail } from './auth.js';
import { workspaceAccess } from './billing-access.js';
import { financeQuery, financeTransaction } from './finance-store.js';
import { paymentSheetState, readPaymentSheet } from './google-integrations.js';
import { merchantKey } from './merchant-rules.js';
import { Company, Entry, PlannedPayment, User } from './models.js';
import { businessDay } from '../../shared/finance.js';
import { scheduledPayments, shiftDay } from '../../shared/planning.js';
import { cents, choice, dateValue, HttpError, string } from './validation.js';

const invalid = (message) => { throw new HttpError(400, message); };

export function reminderDays(value) {
  if (value == null || value === '') return null;
  return choice(value, [0, 1, 3, 7], 'reminder lead time');
}

function nextMonth(date) {
  const value = new Date(date);
  const next = new Date(Date.UTC(value.getUTCFullYear(), value.getUTCMonth() + 1, 1));
  const last = new Date(Date.UTC(next.getUTCFullYear(), next.getUTCMonth() + 1, 0)).getUTCDate();
  next.setUTCDate(Math.min(last, value.getUTCDate()));
  return shiftDay(next);
}

function recurringSuggestions({ stats, payments }) {
  const existing = new Set(payments.map(({ description, type }) => `${type}:${merchantKey(description)}`));
  return stats.insights.repeated.flatMap((item) => {
    const key = `${item.type}:${merchantKey(item.description)}`;
    if (existing.has(key) || item.min * 1.3 < item.max) return [];
    const date = nextMonth(item.last);
    return [{ sourceKey: `recurring:${digest(key)}`, source: 'recurring', description: item.description,
      type: item.type, cents: Math.round(item.total / 3), date: date < stats.asOf ? nextMonth(date) : date,
      repeat: 'monthly', first: item.first, last: item.last, category: item.category }];
  });
}

function importedRows(csv, currency) {
  let rows;
  const required = ['reference', 'description', 'due_date', 'amount', 'type'];
  try {
    rows = parse(string(csv, 'CSV contents', 150_000), { bom: true, trim: true, skip_empty_lines: true,
      max_record_size: 4096, columns(headers) {
        const keys = headers.map((key) => key.toLowerCase());
        if (!required.every((key) => keys.includes(key)) || new Set(keys).size !== keys.length) {
          invalid('Use the CSV template with reference, description, due_date, amount and type.');
        }
        return keys;
      } });
  } catch (error) {
    if (error instanceof HttpError) throw error;
    invalid('Check that every CSV row matches the header and any commas in descriptions are quoted.');
  }
  if (!rows.length || rows.length > 200) invalid('Import between 1 and 200 open invoices or bills at a time.');
  const seen = new Set();
  return rows.map((row, index) => {
    try {
      const reference = string(row.reference, 'Reference', 80);
      const type = choice(row.type?.toLowerCase(), ['income', 'expense'], 'payment type');
      if (row.currency && row.currency.toUpperCase() !== currency) invalid(`Use the workspace currency (${currency}).`);
      const sourceKey = `invoice:${digest(`${type}:${reference.normalize('NFKC').toLowerCase()}`)}`;
      if (seen.has(sourceKey)) invalid('Use a unique reference for each invoice or bill.');
      seen.add(sourceKey);
      return { sourceKey, reference, description: string(row.description, 'Description', 100),
        date: dateValue(row.due_date), cents: cents(row.amount), type };
    } catch (error) {
      if (!(error instanceof HttpError)) throw error;
      invalid(`CSV record ${index + 1}. ${error.message}`);
    }
  });
}

const importedSuggestion = (item) => ({ sourceKey: item.source_key, source: 'invoice', reference: item.reference,
  description: item.description, cents: Number(item.cents), type: item.type, date: shiftDay(item.date), repeat: 'once' });

export function registerPaymentReview(api, { auth, growth, editor, wrap, changed, planner, paymentRow, externalLimit }) {
  api.get('/planning/payment-review', auth, growth, wrap(async (req, res) => {
    const company = req.company._id;
    const [plan, incoming] = await Promise.all([
      planner(req.company),
      financeQuery('select source_key, reference, description, cents, type, date::text as date from burnrate.payment_suggestions where company_id = $1 order by date',
        [String(company)]).then(({ rows }) => rows),
    ]);
    const scheduled = new Set(plan.payments.map(({ sourceKey }) => sourceKey));
    const suggestions = [...incoming.map(importedSuggestion), ...recurringSuggestions(plan)]
      .filter(({ sourceKey }) => !scheduled.has(sourceKey));
    const sheets = await paymentSheetState(req);
    res.json({ asOf: plan.asOf, suggestions, sheets, emailAvailable: !req.company.demo && mailState().mail && Boolean(configuredPublicOrigin()),
      upcoming: plan.forecast.weeks.flatMap(({ items }) => items)
        .filter(({ due }) => due <= shiftDay(plan.asOf, 14)).slice(0, 30),
    });
  }));

  const importPayments = async (req, res, csv) => {
    const company = req.company._id;
    const rows = importedRows(csv, req.company.currency);
    const added = await financeTransaction(async (sql) => {
      const companyId = String(company);
      await sql.query('select pg_advisory_xact_lock(14437183, hashtext($1))', [`payment-import:${companyId}`]);
      const { rows: existing } = await sql.query(
        'select source_key, cents, date::text as date, description from burnrate.payment_suggestions where company_id = $1', [companyId]);
      const byKey = new Map(existing.map((item) => [item.source_key, item]));
      const newRows = rows.filter(({ sourceKey }) => !byKey.has(sourceKey));
      if (newRows.length + existing.length > 500) invalid('This workspace can stage up to 500 open invoices and bills. Remove outdated imports first.');
      const conflicts = rows.filter((row) => {
        const old = byKey.get(row.sourceKey);
        return old && (Number(old.cents) !== row.cents || shiftDay(old.date) !== shiftDay(row.date) || old.description !== row.description);
      }).map(({ reference }) => reference);
      if (conflicts.length) invalid(`These references already exist with different details: ${conflicts.slice(0, 5).join(', ')}. Remove the old drafts or edit their scheduled payments.`);
      if (!newRows.length) return 0;
      const { rowCount } = await sql.query(`insert into burnrate.payment_suggestions (company_id, source_key, reference, description, cents, type, date)
        select $1, "sourceKey", reference, description, cents, type, date from jsonb_to_recordset($2::jsonb)
        as records("sourceKey" text, reference text, description text, cents bigint, type text, date date)`,
      [companyId, JSON.stringify(newRows.map((item) => ({ ...item, date: shiftDay(item.date) })))]);
      return rowCount;
    });
    changed(company);
    res.status(201).json({ added, existing: rows.length - added });
  };
  api.post('/planning/payment-review/import', auth, growth, editor, wrap((req, res) => importPayments(req, res, req.body?.csv)));
  api.post('/planning/payment-review/sheets', auth, growth, editor, externalLimit,
    wrap(async (req, res) => importPayments(req, res, await readPaymentSheet(req))));

  api.post('/planning/payment-review/accept', auth, growth, editor, wrap(async (req, res) => {
    const company = req.company._id;
    const sourceKey = string(req.body?.sourceKey, 'Suggestion', 90);
    const scope = { company, sourceKey };
    const previous = await PlannedPayment.findOne(scope).lean();
    if (previous) return res.json(paymentRow(previous));
    const { rows: [imported] } = await financeQuery('select source_key, reference, description, cents, type, date::text as date from burnrate.payment_suggestions where company_id = $1 and source_key = $2',
      [String(company), sourceKey]);
    const item = imported ? importedSuggestion(imported) : recurringSuggestions(await planner(req.company)).find((row) => row.sourceKey === sourceKey);
    if (!item) throw new HttpError(404, 'This suggestion is no longer available.');
    if (await PlannedPayment.countDocuments({ company }) >= 100) invalid('This workspace can schedule up to 100 items.');
    const lead = reminderDays(req.body?.reminderDays);
    const date = req.body?.date ? dateValue(req.body.date) : dateValue(item.date);
    const amount = req.body?.amount === undefined ? item.cents : cents(req.body.amount);
    let saved;
    try {
      saved = await PlannedPayment.findOneAndUpdate(scope, { $setOnInsert: { description: item.description,
        type: item.type, cents: amount, date, repeat: item.repeat, reminderDays: lead, expiresAt: req.company.expiresAt,
      } }, { upsert: true, new: true });
    } catch (error) {
      if (error.code !== 11000) throw error;
      saved = await PlannedPayment.findOne(scope).lean();
      if (!saved) throw error;
    }
    changed(company);
    res.status(201).json(paymentRow(saved));
  }));

  api.post('/planning/payment-review/remove', auth, growth, editor, wrap(async (req, res) => {
    const company = req.company._id;
    const sourceKey = string(req.body?.sourceKey, 'Suggestion', 90);
    if (await PlannedPayment.exists({ company, sourceKey })) throw new HttpError(409, 'This item is already scheduled. Edit it under Scheduled payments.');
    const removed = await financeQuery('delete from burnrate.payment_suggestions where company_id = $1 and source_key = $2',
      [String(company), sourceKey]);
    if (!removed.rowCount) throw new HttpError(404, 'Import draft not found.');
    changed(company);
    res.sendStatus(204);
  }));
}

export async function checkPaymentReminders({ now = new Date(), send = sendMail } = {}) {
  await financeQuery('delete from burnrate.payment_reminders where due_date < $1::date - 45', [shiftDay(now)]);
  const { rows: companies } = await financeQuery(
    'select distinct company_id from burnrate.planned_payments where reminder_days is not null');
  for (const { company_id: id } of companies) {
    const company = await Company.findOne({ _id: id, demo: { $ne: true } }).lean();
    if (!company) continue;
    const access = await workspaceAccess(company, now);
    if (!access.allowed || !access.growth) continue;
    const root = company.billingRoot ? await Company.findById(company.billingRoot).select('owner').lean() : company;
    const owner = root?.owner && await User.findOne({ _id: root.owner, verified: true, adminSuspendedAt: null }).select('email').lean();
    if (!owner) continue;
    const today = shiftDay(businessDay(company, now));
    const planned = await PlannedPayment.find({ company: company._id, reminderDays: { $gte: 0 } }).lean();
    for (const payment of planned) {
      // An existing cleared occurrence remains complete unless its ledger row no longer matches.
      const links = await Entry.find({ company: company._id, _id: { $in: payment.cleared.map(({ transaction }) => transaction) },
        type: payment.type, cents: payment.cents, deletedAt: null }).select('_id').lean();
      const valid = new Set(links.map(({ _id }) => String(_id)));
      const occurrences = scheduledPayments([{ ...payment, date: shiftDay(payment.date),
        cleared: payment.cleared.filter(({ transaction }) => valid.has(String(transaction))).map(({ date }) => ({ date: shiftDay(date) })),
      }], today, shiftDay(today, payment.reminderDays));
      for (const { due } of occurrences.filter((item) => item.due >= today)) {
        const key = [String(payment._id), due];
        const claimed = await financeQuery(`insert into burnrate.payment_reminders
          (company_id, payment_id, due_date, claimed_until) values ($1, $2, $3, $4::timestamptz + interval '30 minutes')
          on conflict (payment_id, due_date) do update set claimed_until = excluded.claimed_until
          where burnrate.payment_reminders.sent_at is null and burnrate.payment_reminders.claimed_until <= $4 returning payment_id`,
        [String(company._id), ...key, now]);
        if (!claimed.rowCount) continue;
        const link = new URL('/#runway=payments', configuredPublicOrigin() || 'http://127.0.0.1:5173');
        if (company.billingRoot) link.searchParams.set('workspace', String(company._id));
        const amount = new Intl.NumberFormat('en', { style: 'currency', currency: company.currency }).format(payment.cents / 100);
        try {
          await send(owner.email, 'BurnRate payment reminder', `${payment.description} (${amount}) is expected on ${due}. Review it in BurnRate: ${link.href}`,
            { kind: 'payment-reminder', company: company._id, idempotencyKey: `burnrate-payment:${payment._id}:${due}` });
          await financeQuery('update burnrate.payment_reminders set sent_at = statement_timestamp() where payment_id = $1 and due_date = $2', key);
        } catch (error) {
          console.error('Payment reminder delivery failed.', error.name);
        }
      }
    }
  }
}

export function runPaymentReminders() {
  if (!mailState().mail || !configuredPublicOrigin()) return;
  return checkPaymentReminders();
}

export function startPaymentReminders() {
  if (!mailState().mail || !configuredPublicOrigin()) return;
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try { await runPaymentReminders(); }
    catch (error) { console.error('Payment reminders could not run.', error.name); }
    finally { running = false; }
  };
  void tick();
  setInterval(tick, 15 * 60_000).unref();
}
