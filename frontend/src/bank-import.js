import { businessDay } from '../../shared/finance.js';
import { classifyTransaction } from '../../shared/transaction-category.js';

export const bankFileLimit = 5_000_000;
const rowLimit = 12_000;
const transactionLimit = 1000;
const missingDetails = 'No transaction details found. Upload a statement or a balance sheet with dated transaction rows, descriptions, and debit/credit or amount columns.';

const headings = {
  date: ['transaction date', 'txn date', 'txn dt', 'tran date', 'tran dt', 'trans date', 'transaction datetime', 'date', 'posting date', 'post date', 'booking date', 'entry date', 'value date', 'value dt'],
  description: ['description', 'transaction description', 'line description', 'narration', 'transaction narration', 'particulars', 'transaction particulars', 'transaction details', 'txn details', 'details', 'remarks', 'transaction remarks', 'memo', 'transaction memo', 'payee', 'merchant', 'vendor', 'counterparty', 'name'],
  debit: ['debit', 'debits', 'dr', 'debit dr', 'debit amount', 'debit amt', 'withdrawal', 'withdrawals', 'withdrawal dr', 'withdrawal amount', 'withdrawal amt', 'amount withdrawn', 'money out', 'paid out'],
  credit: ['credit', 'credits', 'cr', 'credit cr', 'credit amount', 'credit amt', 'deposit', 'deposits', 'deposit cr', 'deposit amount', 'deposit amt', 'amount deposited', 'money in', 'paid in'],
  amount: ['amount', 'transaction amount', 'txn amount', 'signed amount', 'net amount'],
  balance: ['balance', 'running balance', 'closing balance', 'available balance', 'balance amount'],
  direction: ['type', 'transaction type', 'direction', 'dr cr', 'cr dr', 'debit credit', 'credit debit'],
  reference: ['reference', 'reference number', 'ref', 'ref no', 'chq ref no', 'cheque number', 'cheque no', 'chq no', 'transaction id', 'txn id', 'utr'],
  currency: ['currency', 'currency code', 'ccy'],
  category: ['category', 'transaction category', 'expense category', 'income category', 'classification'],
  account: ['account name', 'ledger account', 'gl account', 'general ledger account', 'account'],
  counterparty: ['counterparty', 'payee', 'merchant', 'vendor', 'payer'],
  notes: ['notes', 'transaction notes', 'additional details'],
};

const headingText = (value) => String(value ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const dateOrderInHeading = / (d{1,2} m{1,2}|m{1,2} d{1,2}) y{2,4}$/;
const normalizeHeading = (value) => headingText(value)
  .replace(dateOrderInHeading, '').replace(/ y{2,4} m{1,2} d{1,2}$/, '')
  .replace(/ (in )?(usd|inr|eur|gbp|cad|aud|rs)$/, '');

function identifyColumns(cells) {
  const names = cells.map(normalizeHeading);
  return Object.fromEntries(Object.entries(headings).map(([field, aliases]) => [
    field, aliases.map((name) => names.indexOf(name)).find((index) => index !== -1) ?? -1,
  ]));
}

function missingColumns(columns) {
  return [columns.date < 0 && 'date', columns.description < 0 && 'description',
    columns.debit < 0 && columns.credit < 0 && columns.amount < 0 && 'debit, credit, or amount'].filter(Boolean);
}

export function bankColumns(cells) {
  const columns = identifyColumns(cells);
  return missingColumns(columns).length ? null : columns;
}

const months = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const isoDate = (year, month, day) => [year, month, day].map((part) => String(part).padStart(2, '0')).join('-');

function readDate(value, order, excel1904) {
  if (value instanceof Date) return Number.isNaN(+value) ? '' : value.toISOString().slice(0, 10);
  if (typeof value === 'number' && excel1904 !== undefined && value >= (excel1904 ? 0 : 1) && value < 3_000_000) {
    if (!excel1904 && Math.floor(value) === 60) return '';
    const offset = excel1904 ? 24107 : value < 60 ? 25568 : 25569;
    return new Date((Math.floor(value) - offset) * 86_400_000).toISOString().slice(0, 10);
  }
  const text = String(value ?? '').trim().replace(/[ T]\d{1,2}:\d{2}(?::\d{2})?(?:\s?[AP]M)?(?:\.\d+)?(?:Z)?$/i, '');
  const yearFirst = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(text);
  if (yearFirst) return isoDate(...yearFirst.slice(1).map(Number));
  const parts = text.split(/[-/.\s,]+/);
  if (parts.length !== 3 || !/^\d{2}(?:\d{2})?$/.test(parts[2])) return '';
  const [first, second, yr] = parts;
  const year = yr.length === 4 ? Number(yr) : Number(yr) + (Number(yr) < 70 ? 2000 : 1900);
  const monthFromName = (name) => /^[a-z]{3,9}$/i.test(name) ? months.indexOf(name.slice(0, 3).toLowerCase()) + 1 : 0;
  const firstMonth = monthFromName(first);
  const secondMonth = monthFromName(second);
  if (firstMonth && /^\d{1,2}$/.test(second)) return isoDate(year, firstMonth, Number(second));
  if (secondMonth && /^\d{1,2}$/.test(first)) return isoDate(year, secondMonth, Number(first));
  if (!/^\d{1,2}$/.test(first) || !/^\d{1,2}$/.test(second)) return '';
  return order === 'mdy' ? isoDate(year, Number(first), Number(second)) : isoDate(year, Number(second), Number(first));
}

function calendarDate(value) {
  if (value < '1900-01-01') return '';
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(+date) && date.toISOString().slice(0, 10) === value ? value : '';
}

const directions = {
  cr: 'income', credit: 'income', deposit: 'income', income: 'income', 'money in': 'income',
  dr: 'expense', debit: 'expense', withdrawal: 'expense', expense: 'expense', 'money out': 'expense',
};
const currencyMarks = { '₹': ['INR'], '€': ['EUR'], '£': ['GBP'], '$': ['USD', 'CAD', 'AUD'], 'rs': ['INR'] };
const allowedCurrencies = (mark) => currencyMarks[mark.toLowerCase().replace('.', '')] ?? [mark.toUpperCase()];

function readAmount(value, currency) {
  let text = String(value ?? '').trim().replace(/\u2212/g, '-');
  if (!text || /^[-–—]+$/.test(text)) return { cents: 0 };
  const marker = /\s*(cr|dr)\.?$/i.exec(text);
  if (marker) text = text.slice(0, marker.index).trim();
  const negative = /^\(.*\)$/.test(text);
  if (negative) text = text.slice(1, -1).trim();
  text = text.replace(/USD|INR|EUR|GBP|CAD|AUD|\brs\.?|[₹€£$]/gi, (mark) => {
    if (!allowedCurrencies(mark).includes(currency)) throw new Error(`The amount uses a currency other than ${currency}.`);
    return '';
  }).trim();
  const signed = /^[+-]/.test(text);
  if (negative && signed) throw new Error('Check the amount sign.');
  const sign = negative || text.startsWith('-') ? -1 : 1;
  if (signed) text = text.slice(1).trim();
  if (/^(?:\d+|\d{1,3}(?:\.\d{3})+),\d{1,2}$/.test(text)) {
    text = text.replaceAll('.', '').replace(',', '.');
  } else if (/^(?:\d{1,3}(?:,\d{3})+|\d{1,2}(?:,\d{2})*,\d{3})(?:\.\d{1,2})?$/.test(text)) {
    text = text.replaceAll(',', '');
  }
  const amount = /^(\d{1,12})(?:\.(\d{1,2}))?$/.exec(text);
  if (!amount) throw new Error('Enter a valid amount with up to two decimal places.');
  const cents = Number(amount[1]) * 100 + Number((amount[2] ?? '').padEnd(2, '0'));
  return { cents: cents * sign, direction: directions[marker?.[1].toLowerCase()] };
}

function movement(cells, columns, currency, problem) {
  const amountIn = (field) => {
    try {
      return readAmount(cells[columns[field.toLowerCase()]], currency);
    } catch (error) {
      problem(field, error.message);
      return null;
    }
  };
  if (columns.debit >= 0 || columns.credit >= 0) {
    const debit = amountIn('Debit');
    const credit = amountIn('Credit');
    if (debit?.direction === 'income') problem('Debit', 'The debit column contains a credit amount.');
    if (credit?.direction === 'expense' || credit?.cents < 0) problem('Credit', 'The credit column contains a debit amount.');
    if (!debit || !credit) return null;
    if (debit.cents && credit.cents) problem('Debit and credit', 'Enter an amount in only one of these columns.');
    return credit.cents ? { type: 'income', cents: Math.abs(credit.cents) } : { type: 'expense', cents: Math.abs(debit.cents) };
  }
  const amount = amountIn('Amount');
  const label = String(cells[columns.direction] ?? '').trim().toLowerCase();
  const direction = Object.hasOwn(directions, label) ? directions[label] : undefined;
  if (label && !direction) problem('Direction', 'Use a debit or credit label such as DR or CR.');
  if (!amount) return null;
  if ((amount.direction && direction && amount.direction !== direction) || (amount.cents < 0 && (amount.direction ?? direction) === 'income')) {
    problem('Direction', 'The transaction direction conflicts with the amount.');
  }
  return { type: amount.direction ?? direction ?? (amount.cents < 0 ? 'expense' : 'income'), cents: Math.abs(amount.cents) };
}

const isStatementSummary = /^(?:(?:opening|closing|beginning|ending|starting|previous|brought forward|carried forward) balance|balance (?:brought forward|carried forward|b\/f|c\/f)|brought forward|carried forward|b\/f|c\/f|(?:grand |sub\s*)?totals?|total (?:debits?|credits?|withdrawals?|deposits?|movement|balance)(?: amount)?)(?:$|\s*[:–—]|\s+as (?:of|on|at)\b)/i;
const isBalanceSheetTotal = /^total (?:(?:non[- ]?current|current|fixed|net) )?(?:assets|liabilities|equity|liabilities and equity|income|revenue|expenses)$/i;
const isSummary = (value) => isStatementSummary.test(value) || isBalanceSheetTotal.test(value);
const cellText = (value) => String(value ?? '').trim();
const amountFields = (columns) => columns.debit >= 0 || columns.credit >= 0 ? ['debit', 'credit'] : ['amount'];

function transactionRows(table) {
  let columns;
  let incompleteHeader;
  let dateHint;
  let currencyMarksInHeader;
  const rows = [];
  let closingRow;
  const orders = new Set();

  for (const { cells, location } of table.rows) {
    const header = identifyColumns(cells);
    const missing = missingColumns(header);
    if (!missing.length) {
      columns = header;
      const hint = dateOrderInHeading.exec(headingText(cells[columns.date]));
      dateHint = hint ? (hint[1].startsWith('d') ? 'dmy' : 'mdy') : null;
      if (dateHint) orders.add(dateHint);
      currencyMarksInHeader = amountFields(columns).flatMap((field) =>
        cellText(cells[columns[field]]).match(/\b(?:usd|inr|eur|gbp|cad|aud|rs)\b|[₹€£$]/gi) ?? []);
      continue;
    }
    if (!columns) {
      if (missing.length === 1) incompleteHeader ??= { location, field: 'Columns', message: `Missing a ${missing[0]} column.` };
      continue;
    }
    const value = cells[columns.date];
    const description = cellText(cells[columns.description]);
    if (isSummary(cellText(value)) || (isSummary(description) && (!value || !/^total$/i.test(description)))) {
      if (/^(?:closing|ending|carried forward) balance\b/i.test(description || cellText(value))) {
        closingRow = { value, balance: cells[columns.balance] };
      }
      continue;
    }
    const hasAmount = amountFields(columns).some((field) => {
      const text = cellText(cells[columns[field]]);
      return text && !/^[-−–—]+$/.test(text);
    });
    const dayFirst = readDate(value, 'dmy', table.excel1904);
    const monthFirst = readDate(value, 'mdy', table.excel1904);
    if (!dayFirst && !monthFirst && (table.pdf ? !value || !description || !hasAmount : !description && !hasAmount)) continue;
    const dmy = calendarDate(dayFirst);
    const mdy = calendarDate(monthFirst);
    if (!dateHint && Boolean(dmy) !== Boolean(mdy)) orders.add(dmy ? 'dmy' : 'mdy');
    rows.push({ cells, columns, location, value, description, hasAmount, dmy, mdy, dateHint, currencyMarksInHeader });
  }
  return { rows, orders, closingRow, incompleteHeader: columns ? null : incompleteHeader, name: table.name };
}

function transactionDate(row, orders, fallback, problem) {
  const { dmy, mdy, value, dateHint } = row;
  if (!cellText(value)) return problem('Date', 'A transaction date is required.');
  if (!dmy && !mdy) return problem('Date', `“${cellText(value).slice(0, 80)}” is not a valid transaction date. Use a date such as 2024-07-15.`);
  if (dateHint) return row[dateHint] || problem('Date', 'Use the date format stated in this column header.');
  if (!dmy || !mdy || dmy === mdy) return dmy || mdy;
  if (orders.size > 1) return problem('Date', `“${cellText(value)}” could be read in two ways because the file uses both date formats. Use YYYY-MM-DD for this date.`);
  return row[orders.values().next().value ?? fallback];
}

function statementBalance(value, currency) {
  if (!cellText(value) || /^[-–—]+$/.test(cellText(value))) return null;
  try {
    const { cents, direction } = readAmount(value, currency);
    return direction === 'expense' ? -Math.abs(cents) : cents;
  } catch {
    return null;
  }
}

export function bankTransactions(tables, company) {
  const records = [];
  const evidence = [];
  const closings = [];
  const issues = [];
  const latestDate = businessDay(company).toISOString().slice(0, 10);
  const fallback = company.currency === 'USD' ? 'mdy' : 'dmy';
  const sheets = tables.map(transactionRows);
  const fileOrders = new Set(sheets.flatMap(({ orders }) => [...orders]));
  let usedFallback = false;
  let skipped = 0;
  for (const sheet of sheets) {
    const firstRecord = records.length;
    const orders = sheet.orders.size ? sheet.orders : fileOrders;
    for (const row of sheet.rows) {
      const start = issues.length;
      const problem = (field, message) => { issues.push({ location: row.location, field, message }); };
      const { cells, columns, description, hasAmount, currencyMarksInHeader } = row;
      const date = transactionDate(row, orders, fallback, problem);
      if (date && date > latestDate) problem('Date', 'Transactions must be dated today or earlier.');
      if (!description) problem('Description', 'A transaction description is required.');
      const currency = cellText(cells[columns.currency]).toUpperCase();
      if ((currency && currency !== company.currency) || currencyMarksInHeader.some((mark) => !allowedCurrencies(mark).includes(company.currency))) {
        problem('Currency', `Use the workspace currency (${company.currency}).`);
      }
      if (!hasAmount) problem('Amount', 'Enter a debit, credit, or signed amount.');
      const amount = hasAmount ? movement(cells, columns, company.currency, problem) : null;
      const reference = cellText(cells[columns.reference]);
      const sourceNotes = cellText(cells[columns.notes]);
      const notes = [description.slice(120).trim(), reference && `Reference ${reference}`].filter(Boolean).join('\n');
      if (notes.length > 500) problem('Description and reference', 'Shorten these fields so the generated notes are at most 500 characters.');
      if (issues.length !== start) continue;
      if (!amount.cents) { skipped++; continue; }
      usedFallback ||= !orders.size && row.dmy && row.mdy && row.dmy !== row.mdy;
      const category = classifyTransaction({ type: amount.type, description, notes: sourceNotes,
        sourceCategory: cells[columns.category], account: cells[columns.account], counterparty: cells[columns.counterparty] }, company);
      records.push({ date, description: description.slice(0, 120).trim(), type: amount.type, amount: (amount.cents / 100).toFixed(2), notes, category });
      evidence.push({ reference, balance: statementBalance(cells[columns.balance], company.currency) });
    }
    if (records.length === firstRecord) continue;
    const rows = records.slice(firstRecord);
    const balances = evidence.slice(firstRecord);
    const movementAt = (index) => Math.round(Number(rows[index].amount) * 100) * (rows[index].type === 'income' ? 1 : -1);
    const ascending = rows.every((row, index) => !index || (row.date >= rows[index - 1].date &&
      (balances[index - 1].balance === null || balances[index].balance === null ||
        balances[index].balance === balances[index - 1].balance + movementAt(index))));
    const descending = rows.every((row, index) => !index || (row.date <= rows[index - 1].date &&
      (balances[index - 1].balance === null || balances[index].balance === null ||
        balances[index - 1].balance === balances[index].balance + movementAt(index - 1))));
    if (!ascending && !descending) {
      balances.forEach((item) => { item.balance = null; });
      continue;
    }
    const last = ascending ? rows.length - 1 : 0;
    const explicitBalance = statementBalance(sheet.closingRow?.balance, company.currency);
    const explicitDate = sheet.closingRow && (calendarDate(readDate(sheet.closingRow.value, orders.values().next().value ?? fallback)));
    const closing = explicitBalance ?? (rows.length === 1 || ascending !== descending ? balances[last].balance : null);
    if (closing !== null) closings.push({ date: explicitDate || rows[last].date, cents: closing });
  }
  const hasTransactions = sheets.some(({ rows }) => rows.length);
  for (const { incompleteHeader, name } of sheets) {
    if (incompleteHeader && (!hasTransactions || /\b(?:transactions?|account activity)\b/i.test(name ?? ''))) issues.push(incompleteHeader);
  }
  if (records.length > transactionLimit) issues.push({ message: 'Import up to 1,000 transactions at a time. Export a shorter date range and try again.' });
  if (!records.length && !issues.length) issues.push({ message: skipped ? 'All transaction amounts are zero.' : missingDetails });
  return { records: issues.length ? [] : records, evidence, closing: closings.length === 1 ? closings[0] : null,
    issues, skipped, assumedDateOrder: usedFallback ? fallback : null };
}

async function csvTables(file) {
  const { parse } = await import('csv-parse/browser/esm/sync');
  const bytes = new Uint8Array(await file.arrayBuffer());
  const encoding = bytes[0] === 255 && bytes[1] === 254 ? 'utf-16le' : bytes[0] === 254 && bytes[1] === 255 ? 'utf-16be' : 'utf-8';
  let text;
  try {
    text = new TextDecoder(encoding, { fatal: true }).decode(bytes);
  } catch {
    throw new Error('Cannot read this CSV encoding. Export a UTF-8 CSV or an Excel workbook from your bank.');
  }
  for (const delimiter of [',', ';', '\t']) {
    let rows;
    try {
      rows = parse(text, { delimiter, relax_column_count: true, skip_empty_lines: true, trim: true,
        to: rowLimit + 1, max_record_size: 16_000, info: true });
    } catch {
      continue;
    }
    if (!rows.some(({ record }) => bankColumns(record))) continue;
    if (rows.length > rowLimit) throw new Error('This file has too many rows. Export a shorter date range and try again.');
    return [{ rows: rows.map(({ record, info }) => ({ cells: record, location: `CSV line ${info.lines}` })) }];
  }
  throw new Error(missingDetails);
}

async function workbookTables(file) {
  const { default: ExcelJS } = await import('exceljs/dist/exceljs.min.js');
  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.load(await file.arrayBuffer());
  } catch {
    throw new Error('Cannot read this Excel workbook. Export an unlocked .xlsx file or a CSV from your bank.');
  }
  let count = 0;
  return workbook.worksheets.filter((sheet) => sheet.state === 'visible').map((sheet) => {
    const rows = [];
    sheet.eachRow((row) => {
      if (++count > rowLimit || row.cellCount > 100) throw new Error('This workbook is too large. Export a smaller transaction sheet and try again.');
      const cells = [];
      row.eachCell((cell, column) => {
        const value = cell.value;
        cells[column - 1] = value instanceof Date || typeof value === 'number' ? value : cell.result ?? cell.text;
      });
      rows.push({ cells, location: `${sheet.name}, row ${row.number}` });
    });
    return { rows, name: sheet.name, excel1904: Boolean(workbook.properties.date1904) };
  });
}

export async function readBankFile(file, password) {
  if (!file?.size || file.size > bankFileLimit) throw new Error('Choose a nonempty bank file up to 5 MB.');
  const extension = file.name.split('.').pop().toLowerCase();
  if (extension === 'csv') return csvTables(file);
  if (extension === 'xlsx') return workbookTables(file);
  if (extension === 'pdf') {
    const [{ getDocument, GlobalWorkerOptions }, { default: workerUrl }, { pdfTables }] = await Promise.all([
      import('pdfjs-dist'), import('pdfjs-dist/build/pdf.worker.min.mjs?url'), import('./bank-pdf.js'),
    ]);
    GlobalWorkerOptions.workerSrc = workerUrl;
    return pdfTables(new Uint8Array(await file.arrayBuffer()), getDocument, password);
  }
  throw new Error('Choose a PDF, Excel (.xlsx), or CSV file.');
}
