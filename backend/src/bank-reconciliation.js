import mongoose from 'mongoose';
import { BankReview, Company, Entry } from './models.js';
import { activeEntries, forecastWithEntries, summarizeCurrentFiscalYear, workspaceCashAnchor } from './analytics.js';
import { digest, token } from './auth.js';
import { currencies } from '../../shared/constants.js';
import { merchantHints } from './merchant-rules.js';
import { businessDay } from '../../shared/finance.js';
import { shiftDay } from '../../shared/planning.js';
import { choice, currencyAmount, dateValue, entryFields, HttpError, string } from './validation.js';

const { ObjectId } = mongoose.Types;
const day = (date) => date?.toISOString().slice(0, 10) ?? null;
const normalize = (text) => text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
const rowKey = ({ date, type, cents, foreignAmount }) => `${day(date)}:${type}:${foreignAmount?.cents ?? cents}`;
const signed = ({ type, cents }) => type === 'income' ? cents : -cents;
const bad = (message, status = 400, code) => { throw new HttpError(status, message, code); };
const stale = () => bad('The ledger or bank account changed. Check the statement again before saving.', 409, 'RECHECK_STATEMENT');

export function scopedId(value) {
  if (typeof value !== 'string' || !/^[a-f0-9]{24}$/i.test(value)) bad('Choose a valid record.');
  return new ObjectId(value);
}

function accountOf(company, value) {
  const id = scopedId(value);
  const account = company.bankAccounts?.find(({ _id }) => id.equals(_id));
  if (!account) bad('Bank account not found.', 404);
  return account;
}

export function bankCoverage(periods) {
  const merged = [];
  for (const period of [...periods].sort((a, b) => +a.start - +b.start)) {
    const last = merged.at(-1);
    if (last && day(period.start) <= shiftDay(last.end, 1)) {
      if (period.end > last.end) last.end = period.end;
    } else merged.push({ start: period.start, end: period.end });
  }
  return merged;
}

const publicAccount = ({ _id, name, bankName, accountNumber, ifsc, currency, foreignClosing, cashAsOf, cashCents, coverage = [] }, baseCurrency) => ({
  id: String(_id), name,
  ...(bankName && { bankName }), ...(accountNumber && { accountLastFour: accountNumber.slice(-4) }), ...(ifsc && { ifsc }), currency: currency ?? baseCurrency, asOf: day(cashAsOf), closing: cashCents ?? null,
  ...(foreignClosing && { foreignClosing }),
  coverage: coverage.map(({ start, end }) => ({ start: day(start), end: day(end) })),
  gaps: coverage.slice(1).map(({ start }, index) => ({ start: shiftDay(coverage[index].end, 1), end: shiftDay(start, -1) })),
});

async function withBankLease(id, change) {
  const marker = token();
  const now = new Date();
  const company = await Company.findOneAndUpdate({ _id: id, $or: [
    { 'bankImportLease.until': null }, { 'bankImportLease.until': { $lte: now } },
  ] }, { $set: { bankImportLease: { token: marker, until: new Date(+now + 120_000) } } }, { new: true }).lean();
  if (!company) bad('Another bank import is being saved. Try again in a moment.', 409);
  try {
    return await change(company);
  } finally {
    await Company.updateOne({ _id: id, 'bankImportLease.token': marker }, { $unset: { bankImportLease: '' } });
  }
}

function validateRows(records, evidence, company, bankCurrency, exchangeRate, multiCurrency) {
  if (!Array.isArray(records) || !records.length || records.length > 1000) bad('Include 1–1,000 transactions.');
  if (!Array.isArray(evidence) || evidence.length !== records.length) bad('Check the statement again before sending it.');
  return records.map((record, index) => {
    if (!record || typeof record !== 'object') bad(`Check transaction ${index + 1}.`);
    const fields = entryFields({ ...record, exchangeRate }, company, { bankCurrency, multiCurrency });
    const reference = normalize(string(evidence[index]?.reference ?? '', 'Bank reference', 500, 0));
    const balance = evidence[index]?.balance;
    if (balance != null && (!Number.isSafeInteger(balance) || Math.abs(balance) > 99_999_999_999_999)) bad('Check the running balance.');
    return { ...fields, bankEvidence: { reference: reference ? digest(reference) : null, balance: balance ?? null } };
  });
}

function validatePeriod(input, rows, company) {
  const start = dateValue(input?.start);
  const end = dateValue(input?.end);
  if (start > end || end > businessDay(company) || rows.some(({ date }) => date < start || date > end)) {
    bad('Use a statement period that includes all the transactions and ends today or earlier.');
  }
  return { start, end };
}

function canBeDuplicate(incoming, existing) {
  const reference = incoming.bankEvidence?.reference;
  const storedRef = existing.bankEvidence?.reference;
  const balance = incoming.bankEvidence?.balance;
  const storedBalance = existing.bankEvidence?.balance;
  if ((reference && storedRef && reference !== storedRef) ||
      (balance != null && storedBalance != null && balance !== storedBalance)) return null;
  if ((reference && storedRef === reference) || (balance != null && storedBalance === balance)) return 'strong';
  return normalize(incoming.description) === normalize(existing.description) ? 'possible' : null;
}

export function classifyBankRows(rows, existing, keys) {
  const byAmount = new Map();
  const byImportKey = new Map();
  for (const entry of existing) {
    const key = rowKey(entry);
    if (!byAmount.has(key)) byAmount.set(key, []);
    byAmount.get(key).push(entry);
    if (entry.importKey) byImportKey.set(entry.importKey, entry);
  }
  const exactIds = new Set(keys.map((key) => byImportKey.get(key)).filter(Boolean).map(({ _id }) => String(_id)));
  const matched = rows.map((entry, index) => {
    const exact = byImportKey.get(keys[index]);
    if (exact) return { kind: 'duplicate', exact: String(exact._id), candidates: [] };
    const candidates = (byAmount.get(rowKey(entry)) ?? []).flatMap((other) => {
      if (exactIds.has(String(other._id))) return [];
      const strength = canBeDuplicate(entry, other);
      return strength ? [{
        id: String(other._id), strength, description: other.description, category: other.category,
        balance: other.bankEvidence?.balance ?? null, revision: other.revision ?? 0,
      }] : [];
    });
    return { kind: candidates.length ? 'review' : 'new', candidates };
  });
  // Reserve a strong match only if no other incoming row can claim that occurrence.
  const uses = new Map();
  for (const { candidates } of matched) for (const { id } of candidates) uses.set(id, (uses.get(id) ?? 0) + 1);
  for (const match of matched) {
    if (match.candidates.length === 1 && match.candidates[0].strength === 'strong' && uses.get(match.candidates[0].id) === 1) {
      match.kind = 'duplicate';
      match.exact = match.candidates[0].id;
    }
  }
  return matched;
}

function canPair(indices, statuses) {
  const assigned = new Map();
  function place(index, seen) {
    for (const { id } of statuses[index].candidates) {
      if (seen.has(id)) continue;
      seen.add(id);
      if (!assigned.has(id) || place(assigned.get(id), seen)) {
        assigned.set(id, index);
        return true;
      }
    }
    return false;
  }
  return indices.every((index) => place(index, new Set()));
}

function impactSpan(options) {
  if (!options.length) return null;
  const cash = options.map((item) => item.cash);
  const finite = options.map((item) => item.months).filter((months) => months !== null);
  const statuses = [...new Set(options.filter((item) => item.months === null).map((item) => item.status))];
  const low = finite.length ? Math.min(...finite) : null;
  const high = finite.length ? Math.max(...finite) : null;
  return {
    cashLow: Math.min(...cash), cashHigh: Math.max(...cash), low, high, statuses,
    stable: low === high && (!finite.length ? statuses.length === 1 : !statuses.length),
  };
}

export function importImpact(stats, company, account, rows, statuses, choices) {
  const confirmed = [];
  const uncertain = [];
  const duplicates = [];
  for (const [index, status] of statuses.entries()) {
    if (status.kind === 'new' || choices[index] === 'new') confirmed.push(rows[index]);
    else if (status.kind === 'review') {
      if (choices[index] === 'duplicate') duplicates.push(index);
      else uncertain.push(index);
    }
  }
  if (!canPair(duplicates, statuses)) bad('Those rows cannot all match distinct existing transactions. Check the choices.');
  const baseline = forecastWithEntries(stats, company, account, confirmed);
  const compare = (index, repeated, separate) => ({
    index, repeated, separate, canDuplicate: Boolean(repeated),
    changesRunway: Boolean(repeated && (repeated.months !== separate.months || repeated.status !== separate.status)),
  });
  if (uncertain.length > 8) {
    // For large sets show a feasible row-level comparison with the other unresolved items treated as separate.
    const separated = forecastWithEntries(stats, company, account, [...confirmed, ...uncertain.map((index) => rows[index])]);
    const effects = uncertain.map((index) => compare(index, canPair([...duplicates, index], statuses) ?
      forecastWithEntries(stats, company, account, [...confirmed, ...uncertain.filter((other) => other !== index).map((other) => rows[other])]) : null,
      separated));
    return { range: null, effects, baseline, limited: true };
  }
  const outcomes = new Map();
  for (let mask = 0; mask < 2 ** uncertain.length; mask++) {
    const repeated = [...duplicates];
    const additions = [...confirmed];
    uncertain.forEach((index, position) => {
      if (mask & (1 << position)) repeated.push(index);
      else additions.push(rows[index]);
    });
    if (canPair(repeated, statuses)) outcomes.set(mask, forecastWithEntries(stats, company, account, additions));
  }
  const effects = uncertain.map((index, position) => {
    let example;
    const bit = 1 << position;
    for (const [mask, separate] of outcomes) {
      if (mask & bit || !outcomes.has(mask | bit)) continue;
      const result = compare(index, outcomes.get(mask | bit), separate);
      example ??= result;
      if (result.changesRunway) return result;
    }
    return example ?? compare(index, null, outcomes.get(0));
  });
  return { range: impactSpan([...outcomes.values()]), effects, baseline, limited: false };
}

const choicesFor = (input, statuses) => statuses.map((status, index) =>
  status.kind === 'review' ? choice(input?.[index] ?? 'pending', ['new', 'duplicate', 'pending'], 'review decision') : status.kind);

async function inspect(company, request, { multiCurrency }) {
  const account = accountOf(company, request.account);
  const bankCurrency = account.currency ?? company.currency;
  if (bankCurrency !== company.currency && !multiCurrency) {
    bad('Multiple currencies require the Team plan.', 403, 'PLAN_FEATURE_REQUIRED');
  }
  let rows;
  let keys;
  let period;
  if (request.reviewIds) {
    if (request.closing != null || request.exchangeRate != null) bad('A pending row already has its statement amount and exchange rate.');
    if (!Array.isArray(request.reviewIds) || !request.reviewIds.length || request.reviewIds.length > 1000) bad('Choose rows to review.');
    const ids = request.reviewIds.map(scopedId);
    if (new Set(ids.map(String)).size !== ids.length) bad('Choose each review row once.');
    const pending = await BankReview.find({ _id: { $in: ids }, company: company._id, account: account._id }).lean();
    const lookup = new Map(pending.map((row) => [String(row._id), row]));
    if (pending.length !== ids.length) stale();
    const ordered = ids.map((id) => lookup.get(String(id)));
    rows = ordered.map(({ entry }) => entry);
    keys = ordered.map(({ key }) => key);
    const days = rows.map(({ date }) => day(date)).sort();
    period = { start: dateValue(days[0]), end: dateValue(days.at(-1)) };
  } else {
    rows = validateRows(request.records, request.evidence, company, bankCurrency, request.exchangeRate, multiCurrency);
    period = validatePeriod(request.period, rows, company);
    // Match statement amounts in the bank's currency even when a later upload uses a different exchange rate.
    const identity = rows.map(({ date, type, cents, foreignAmount, description, bankEvidence }) =>
      [day(date), type, foreignAmount?.cents ?? cents, normalize(description), bankEvidence]);
    const batch = digest(JSON.stringify([String(account._id), day(period.start), day(period.end), identity]));
    keys = rows.map((_, index) => `bank:${batch}:${index}`);
  }
  const existing = await Entry.find({ company: company._id, bankAccount: account._id, ...activeEntries,
    date: { $gte: period.start, $lte: period.end } }).sort({ _id: 1 }).select('date type cents foreignAmount description category bankEvidence importKey revision').lean();
  const statuses = classifyBankRows(rows, existing, keys);
  const choices = choicesFor(request.choices, statuses);
  let closing;
  if (request.closing) {
    const closingDate = dateValue(request.closing.date);
    if (+closingDate !== +period.end) bad('Confirm the closing balance on the last day of the statement.');
    if (account.cashAsOf && closingDate < account.cashAsOf) bad('This account already has a more recent confirmed balance. Clear the closing balance to import older history.');
    closing = currencyAmount(request.closing.amount, bankCurrency, request.exchangeRate, company.currency, multiCurrency,
      { allowZero: true, allowNegative: true });
  }
  // Include every input used by the preview so edits between review and commit trigger a recheck.
  const now = new Date();
  const stats = await summarizeCurrentFiscalYear(company, 3, now, true);
  const projectedCompany = closing && !workspaceCashAnchor(company) ? {
    ...company, bankAccounts: company.bankAccounts.map((item) => item._id.equals(account._id) ?
      { ...item, cashAsOf: period.end, cashCents: closing.cents } : item),
  } : company;
  const projectedAccount = projectedCompany.bankAccounts.find((item) => item._id.equals(account._id));
  const projectedStats = projectedCompany === company ? stats : await summarizeCurrentFiscalYear(projectedCompany, 3, now, true);
  const impact = importImpact(projectedStats, projectedCompany, projectedAccount, rows, statuses, choices);
  const checksum = digest(JSON.stringify([keys, rows, statuses, choices, +period.start, +period.end, request.closing ?? null,
    stats.asOf, stats.cash, stats.forecastInputs, stats.current, impact]));
  return { account, rows, keys, period, closing, statuses, choices, impact, checksum };
}

function publicReview(review) {
  const { entry, _id } = review;
  return { id: String(_id), description: entry.description, date: day(entry.date), cents: entry.cents, foreignAmount: entry.foreignAmount, type: entry.type, category: entry.category };
}

export function registerBankRoutes(api, { auth, editor, wrap, changed, notify }) {
  api.get('/bank', auth, wrap(async (req, res) => {
    const pending = await BankReview.find({ company: req.company._id }).select('account entry').sort({ createdAt: -1 }).limit(1000).lean();
    res.json({
      accounts: (req.company.bankAccounts ?? []).map((account) => ({
        ...publicAccount(account, req.company.currency), pending: pending.filter(({ account: id }) => id.equals(account._id)).map(publicReview),
      })),
      workspaceBalance: Boolean(workspaceCashAnchor(req.company)),
    });
  }));

  api.post('/bank/accounts', auth, editor, wrap(async (req, res) => {
    const name = string(req.body.name, 'Account name', 70);
    const bankName = req.body.bankName === undefined ? '' : string(req.body.bankName, 'Bank name', 100);
    const accountNumber = string(req.body.accountNumber ?? '', 'Account number', 50, 0).replace(/[\s-]/g, '');
    const ifsc = string(req.body.ifsc ?? '', 'IFSC code', 11, 0).toUpperCase();
    if (accountNumber && !/^\d{4,34}$/.test(accountNumber)) bad('Enter an account number with 4–34 digits.');
    if (ifsc && !/^[A-Z]{4}0[A-Z0-9]{6}$/.test(ifsc)) bad('Enter a valid 11-character IFSC code.');
    const currency = choice(req.body.currency ?? req.company.currency, currencies, 'bank account currency');
    if (currency !== req.company.currency && !req.access.multiCurrency) {
      bad('Multiple currencies require the Team plan.', 403, 'PLAN_FEATURE_REQUIRED');
    }
    const account = await withBankLease(req.company._id, async (company) => {
      const accounts = company.bankAccounts ?? [];
      if (accounts.length >= 20) bad('This workspace can track up to 20 bank accounts.');
      if (accounts.some((item) => item.name.toLowerCase() === name.toLowerCase())) bad('An account with that name already exists.', 409);
      const item = { _id: new ObjectId(), name, currency, coverage: [], ...(bankName && { bankName }),
        ...(accountNumber && { accountNumber }), ...(ifsc && { ifsc }) };
      await Company.updateOne({ _id: company._id }, { $push: { bankAccounts: item } });
      return publicAccount(item, company.currency);
    });
    changed(req.company._id);
    res.status(201).json(account);
  }));

  api.post('/bank/preview', auth, editor, wrap(async (req, res) => {
    const company = await Company.findById(req.company._id).lean();
    const { checksum, statuses, impact, rows } = await inspect(company, req.body, req.access);
    const suggestions = req.body.reviewIds ? [] : await merchantHints(company._id, rows);
    res.json({ checksum, statuses, impact, suggestions });
  }));

  api.post('/bank/import', auth, editor, wrap(async (req, res) => {
    const result = await withBankLease(req.company._id, async (company) => {
      const { account, rows, keys, period, closing, choices, checksum } = await inspect(company, req.body, req.access);
      if (req.body.checksum !== checksum) stale();
      const time = new Date();
      const actor = { id: req.user._id, name: req.user.name || 'Team member' };
      const entryOps = [];
      const reviewOps = [];
      let pending = 0;
      let skipped = 0;
      rows.forEach((entry, index) => {
        const key = keys[index];
        if (choices[index] === 'pending') {
          pending++;
          reviewOps.push({ updateOne: {
            filter: { company: company._id, key },
            update: { $setOnInsert: { company: company._id, key, account: account._id, entry, expiresAt: company.expiresAt } },
            upsert: true,
          } });
          return;
        }
        reviewOps.push({ deleteOne: { filter: { company: company._id, key } } });
        if (choices[index] === 'duplicate') {
          skipped++;
          return;
        }
        entryOps.push({ updateOne: {
          filter: { company: company._id, importKey: key },
          update: { $setOnInsert: {
            ...entry, company: company._id, bankAccount: account._id, importKey: key, expiresAt: company.expiresAt,
            revision: 0, createdAt: time, updatedAt: time, createdBy: actor, activity: [{ action: 'imported', at: time, by: actor }],
          } }, upsert: true, timestamps: false,
        } });
      });
      const entries = entryOps.length ? await Entry.bulkWrite(entryOps, { ordered: false }) : null;
      if (reviewOps.length) await BankReview.bulkWrite(reviewOps, { ordered: false });
      if (!req.body.reviewIds) {
        const coverage = bankCoverage([...(account.coverage ?? []), period]);
        const updates = { 'bankAccounts.$.coverage': coverage };
        if (closing) {
          updates['bankAccounts.$.cashCents'] = closing.cents;
          updates['bankAccounts.$.cashAsOf'] = period.end;
          if (closing.foreignAmount) updates['bankAccounts.$.foreignClosing'] = closing.foreignAmount;
        }
        await Company.updateOne({ _id: company._id, 'bankAccounts._id': account._id }, { $set: updates });
      }
      return { imported: entries?.upsertedCount ?? 0, skipped: skipped + (entries?.matchedCount ?? 0), pending };
    });
    changed(req.company._id);
    if (req.company.runwayEmail) notify(req.company._id);
    res.json(result);
  }));
}
