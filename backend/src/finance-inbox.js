import { activeEntries, summarize } from './analytics.js';
import { scopedId } from './bank-reconciliation.js';
import { financeQuery, financeTransaction } from './finance-store.js';
import { merchantHints, merchantKey, teachMerchant } from './merchant-rules.js';
import { Entry } from './models.js';
import { expenseCategories, incomeCategories } from '../../shared/constants.js';
import { businessDay } from '../../shared/finance.js';
import { shiftDay } from '../../shared/planning.js';
import { cents, choice, HttpError, string } from './validation.js';

const gateways = /\b(?:razorpay|cashfree|stripe|payu|phonepe|paytm|upi)\b/i;
const payout = /\b(?:settlements?|payouts?)\b/i;
const days = (from, to) => ({ $gte: new Date(from), $lte: new Date(to) });
const entryFields = 'description category type date cents revision';
const row = ({ _id, description, category, type, date, cents }) => ({ id: String(_id), description, category, type, date: shiftDay(date), cents });
const invalid = (message) => { throw new HttpError(400, message); };
const provider = ({ description }) => description.match(gateways)?.[0].toLowerCase();
const isDeposit = (entry) => entry.type === 'income' && Boolean(provider(entry) && payout.test(entry.description));

function isComponent(deposit, entry) {
  if (entry.type !== 'income' || entry.date > deposit.date || entry.date < new Date(shiftDay(deposit.date, -7))) return false;
  return !payout.test(entry.description) && provider(entry) === provider(deposit);
}

export function comparableSpending(stats) {
  const { current, previous, day } = stats.insights.comparable;
  const categories = new Map(previous.expenses.map(({ name, cents }) => [name, { name, previous: cents, current: 0 }]));
  for (const { name, cents } of current.expenses) {
    const item = categories.get(name) ?? { name, previous: 0 };
    categories.set(name, { ...item, current: cents });
  }
  return { day, rows: [...categories.values()].map((item) => ({ ...item, delta: item.current - item.previous }))
    .filter(({ delta }) => delta).sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta)).slice(0, 6) };
}

export function registerFinanceInbox(api, { auth, editor, wrap, changed }) {
  const findEntry = (company, id) => Entry.findOne({ company, _id: scopedId(id), ...activeEntries }).select(entryFields).lean();
  api.get('/finance/inbox', auth, wrap(async (req, res) => {
    const company = req.company._id;
    const asOf = shiftDay(businessDay(req.company));
    const [latest, deposits, matches, stats] = await Promise.all([
      Entry.find({ company, ...activeEntries }).select(entryFields).sort({ date: -1, _id: -1 }).limit(100).lean(),
      Entry.find({ company, ...activeEntries, type: 'income', date: days(shiftDay(asOf, -90), asOf),
        $and: [{ description: gateways }, { description: payout }] }).select(entryFields).sort({ date: -1 }).limit(20).lean(),
      financeQuery(`select m.id, m.fees, array_remove(array_agg(e.entry_id), null) as entries,
        max(e.entry_id) filter (where e.is_deposit) as deposit from
        (select id, company_id, fees, created_at from burnrate.settlement_matches where company_id = $1 order by created_at desc limit 30) m
        left join burnrate.settlement_entries e on e.company_id = m.company_id and e.match_id = m.id
        group by m.id, m.fees, m.created_at order by m.created_at desc`, [String(company)]).then(({ rows }) => rows),
      summarize(req.company, 3, new Date(), true),
    ]);
    const hints = await merchantHints(company, latest);
    const seen = new Set();
    const merchants = latest.flatMap((entry, index) => {
      const key = `${entry.type}:${merchantKey(entry.description)}`;
      if (seen.has(key)) return [];
      seen.add(key);
      return [{ ...row(entry), hint: hints[index] }];
    }).slice(0, 12);
    const matchEntries = await Entry.find({ company, _id: { $in: matches.flatMap(({ entries }) => entries) }, ...activeEntries })
      .select(entryFields).lean();
    const byId = new Map(matchEntries.map((entry) => [String(entry._id), entry]));
    const { rows: linkedDeposits } = await financeQuery(
      'select entry_id from burnrate.settlement_entries where company_id = $1 and entry_id = any($2)', [String(company), deposits.map(({ _id }) => String(_id))]);
    const usedDeposits = new Set(linkedDeposits.map(({ entry_id: id }) => id));
    res.json({ asOf, merchants, recurring: stats.insights.repeated.filter(({ type }) => type === 'expense'),
      spending: comparableSpending(stats), deposits: deposits.filter(({ _id }) => !usedDeposits.has(String(_id))).map(row),
      matches: matches.map((match) => {
        const deposit = byId.get(String(match.deposit));
        const credits = match.entries.filter((entry) => entry !== match.deposit).map((entry) => byId.get(String(entry)));
        const fees = Number(match.fees);
        const stale = !deposit || !isDeposit(deposit) || credits.some((entry) => !entry || !isComponent(deposit, entry)) ||
          credits.reduce((total, entry) => total + (entry?.cents ?? 0), 0) - fees !== deposit?.cents;
        return { id: match.id, deposit: deposit ? row(deposit) : null, credits: credits.filter(Boolean).map(row), fees, stale };
      }),
    });
  }));

  api.put('/finance/merchants/:id', auth, editor, wrap(async (req, res) => {
    const company = req.company._id;
    const entry = await findEntry(company, req.params.id);
    if (!entry) throw new HttpError(404, 'Transaction not found.');
    const key = merchantKey(entry.description);
    if (key.length < 3 || /^(?:upi|neft|imps|rtgs|card|payment|transfer)(?:[ /](?:upi|neft|imps|rtgs|card|payment|transfer))*$/.test(key)) {
      invalid('Choose a transaction with a recognizable merchant.');
    }
    const merchant = string(req.body?.merchant, 'Merchant name', 80);
    const category = choice(req.body?.category, entry.type === 'income' ? incomeCategories : expenseCategories, 'category');
    await teachMerchant(company, entry.type, key, merchant, category);
    changed(company);
    res.json({ merchant, category });
  }));

  api.get('/finance/settlements/:id', auth, wrap(async (req, res) => {
    const company = req.company._id;
    const deposit = await findEntry(company, req.params.id);
    if (!deposit || !isDeposit(deposit)) throw new HttpError(404, 'Settlement deposit not found.');
    const candidates = await Entry.find({ company, ...activeEntries, type: 'income', date: days(shiftDay(deposit.date, -7), shiftDay(deposit.date)),
      description: new RegExp(`\\b${provider(deposit)}\\b`, 'i') }).select(entryFields).sort({ date: -1 }).limit(100).lean();
    const { rows: matched } = await financeQuery('select entry_id from burnrate.settlement_entries where company_id = $1 and entry_id = any($2)',
      [String(company), candidates.map(({ _id }) => String(_id))]);
    const used = new Set(matched.map(({ entry_id: id }) => id));
    res.json({ deposit: row(deposit), candidates: candidates.filter((entry) => isComponent(deposit, entry) && !used.has(String(entry._id))).slice(0, 30).map(row) });
  }));

  api.post('/finance/settlements/:id', auth, editor, wrap(async (req, res) => {
    const company = req.company._id;
    const deposit = await findEntry(company, req.params.id);
    if (!deposit || !isDeposit(deposit)) throw new HttpError(404, 'Settlement deposit not found.');
    const selection = req.body?.entries;
    if (!Array.isArray(selection) || !selection.length || selection.length > 30) invalid('Select 1–30 underlying receipts.');
    const ids = [...new Set(selection)].map(scopedId);
    const fees = cents(req.body?.fees ?? '0', { allowZero: true });
    const components = await Entry.find({ company, ...activeEntries, _id: { $in: ids } }).select(entryFields).lean();
    if (components.length !== ids.length || !components.every((entry) => isComponent(deposit, entry))) {
      invalid('Select recorded receipts from the same provider within seven days of the settlement.');
    }
    if (components.reduce((total, entry) => total + entry.cents, 0) - fees !== deposit.cents) {
      invalid('Selected receipts less fees must equal the deposit.');
    }
    try {
      await financeTransaction(async (sql) => {
        const { rows: [match] } = await sql.query(
          'insert into burnrate.settlement_matches (company_id, fees, matched_by) values ($1, $2, $3) returning id',
          [String(company), fees, String(req.user._id)]);
        const { rowCount } = await sql.query(`insert into burnrate.settlement_entries (company_id, match_id, entry_id, is_deposit)
          select e.company_id, $2, e.id, e.id = $3 from burnrate.entries e
          where e.company_id = $1 and e.id = any($4) and e.deleted_at is null`,
        [String(company), match.id, String(deposit._id), [String(deposit._id), ...ids.map(String)]]);
        if (rowCount !== ids.length + 1) throw new HttpError(409, 'Some transactions changed. Reload and try again.');
      });
    } catch (error) {
      if (error.code !== '23505') throw error;
      throw new HttpError(409, 'One of these transactions is already matched. Reload and try again.');
    }
    changed(company);
    res.status(201).json({ matched: true });
  }));

  api.delete('/finance/settlements/:id', auth, editor, wrap(async (req, res) => {
    const company = req.company._id;
    if (!/^[a-f0-9-]{36}$/i.test(req.params.id)) invalid('Choose a valid settlement match.');
    const removed = await financeQuery('delete from burnrate.settlement_matches where company_id = $1 and id::text = $2',
      [String(company), req.params.id]);
    if (!removed.rowCount) throw new HttpError(404, 'Settlement match not found.');
    changed(company);
    res.sendStatus(204);
  }));
}
