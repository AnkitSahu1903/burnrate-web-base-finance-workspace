import { businessDay } from '../../shared/finance.js';

export const bankFileLimit = 5_000_000;
const rowLimit = 12_000;
const transactionLimit = 1000;
const missingDetails = 'No transaction details found. Upload a statement or a balance sheet with dated transaction rows, descriptions, and debit/credit or amount columns.';

const headings = {
  date: ['transaction date', 'txn date', 'txn dt', 'tran date', 'tran dt', 'trans date', 'transaction datetime', 'date', 'posting date', 'post date', 'booking date', 'value date', 'value dt'],
  description: ['description', 'transaction description', 'narration', 'transaction narration', 'particulars', 'transaction particulars', 'transaction details', 'txn details', 'details', 'remarks', 'transaction remarks', 'memo', 'payee', 'merchant', 'name'],
  debit: ['debit', 'debits', 'dr', 'debit dr', 'debit amount', 'debit amt', 'withdrawal', 'withdrawals', 'withdrawal dr', 'withdrawal amount', 'withdrawal amt', 'amount withdrawn', 'money out', 'paid out'],
  credit: ['credit', 'credits', 'cr', 'credit cr', 'credit amount', 'credit amt', 'deposit', 'deposits', 'deposit cr', 'deposit amount', 'deposit amt', 'amount deposited', 'money in', 'paid in'],
  amount: ['amount', 'transaction amount', 'txn amount', 'signed amount', 'net amount'],
  balance: ['balance', 'running balance', 'closing balance', 'available balance', 'balance amount'],
  direction: ['type', 'transaction type', 'direction', 'dr cr', 'cr dr', 'debit credit', 'credit debit'],
  reference: ['reference', 'reference number', 'ref', 'ref no', 'chq ref no', 'cheque number', 'cheque no', 'chq no', 'transaction id', 'txn id', 'utr'],
  currency: ['currency', 'currency code', 'ccy'],
};

const normalizeHeading = (value) => String(value ?? '').toLowerCase()
  .replace(/[^a-z0-9]+/g, ' ').trim().replace(/ (in )?(usd|inr|eur|gbp|cad|aud|rs)$/, '');

export function bankColumns(cells) {
  const names = cells.map(normalizeHeading);
  const columns = Object.fromEntries(Object.entries(headings).map(([field, aliases]) => [
    field, aliases.map((name) => names.indexOf(name)).find((index) => index !== -1) ?? -1,
  ]));
  return columns.date >= 0 && columns.description >= 0 &&
    (columns.debit >= 0 || columns.credit >= 0 || columns.amount >= 0) ? columns : null;
}

const months = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const isoDate = (year, month, day) => [year, month, day].map((part) => String(part).padStart(2, '0')).join('-');

function readDate(value, order, excel1904) {
  if (value instanceof Date) return value.toISOString().slice(0, 10);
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

function movement(cells, columns, currency) {
  if (columns.debit >= 0 || columns.credit >= 0) {
    const debit = readAmount(cells[columns.debit], currency);
    const credit = readAmount(cells[columns.credit], currency);
    if (debit.cents && credit.cents) throw new Error('A transaction row must have a debit or a credit.');
    if (debit.direction === 'income' || credit.direction === 'expense' || credit.cents < 0) {
      throw new Error('The amount direction conflicts with its column.');
    }
    return credit.cents ? { type: 'income', cents: Math.abs(credit.cents) } : { type: 'expense', cents: Math.abs(debit.cents) };
  }
  const amount = readAmount(cells[columns.amount], currency);
  const label = String(cells[columns.direction] ?? '').trim().toLowerCase();
  const direction = Object.hasOwn(directions, label) ? directions[label] : undefined;
  if ((label && !direction) || (amount.direction && direction && amount.direction !== direction) ||
      (amount.cents < 0 && (amount.direction ?? direction) === 'income')) {
    throw new Error('Check the transaction direction. Use debit, credit, or signed amounts.');
  }
  return { type: amount.direction ?? direction ?? (amount.cents < 0 ? 'expense' : 'income'), cents: Math.abs(amount.cents) };
}

const isSummary = (value) => /^(?:(?:opening|closing|beginning|ending|starting|previous|brought forward|carried forward) balance|balance (?:brought forward|carried forward|b\/f|c\/f)|brought forward|carried forward|b\/f|c\/f|(?:grand |sub\s*)?totals?|total (?:debits?|credits?|withdrawals?|deposits?|movement|balance)(?: amount)?)(?:$|\s*[:–—]|\s+as (?:of|on)\b)/i.test(String(value ?? '').trim());

export function bankTransactions(tables, company, order) {
  const records = [];
  const latestDate = businessDay(company).toISOString().slice(0, 10);
  let skipped = 0;
  for (const table of tables) {
    let columns = null;
    let currencyMarksInHeader = [];
    for (const { cells, location } of table.rows) {
      const header = bankColumns(cells);
      if (header) {
        columns = header;
        currencyMarksInHeader = [header.amount, header.debit, header.credit].flatMap((index) =>
          String(cells[index] ?? '').match(/\b(?:usd|inr|eur|gbp|cad|aud|rs)\b|[₹€£$]/gi) ?? []);
        continue;
      }
      if (!columns) continue;
      const value = cells[columns.date];
      const description = String(cells[columns.description] ?? '').trim();
      if (isSummary(value) || (isSummary(description) && (!value || !/^totals?$/i.test(description)))) continue;
      const hasAmount = [columns.amount, columns.debit, columns.credit].some((index) => String(cells[index] ?? '').trim());
      const date = readDate(value, order, table.excel1904);
      if (!date && (!description || !hasAmount || (!value && table.pdf))) continue;
      try {
        const decoded = new Date(`${date}T00:00:00.000Z`);
        if (Number.isNaN(+decoded) || decoded.toISOString().slice(0, 10) !== date || date < '1900-01-01' || date > latestDate) {
          throw new Error('Check the date and the selected date format. Transactions must be dated today or earlier.');
        }
        if (!description) throw new Error('The transaction description is missing.');
        const currency = String(cells[columns.currency] ?? '').trim().toUpperCase();
        if ((currency && currency !== company.currency) || currencyMarksInHeader.some((mark) => !allowedCurrencies(mark).includes(company.currency))) {
          throw new Error(`Use a file in the workspace currency (${company.currency}).`);
        }
        if (!hasAmount) throw new Error('The transaction amount is missing.');
        const { type, cents } = movement(cells, columns, company.currency);
        if (!cents) { skipped++; continue; }
        const reference = String(cells[columns.reference] ?? '').trim();
        const notes = [description.slice(120).trim(), reference && `Reference ${reference}`].filter(Boolean).join('\n');
        if (notes.length > 500) throw new Error('The description and reference are too long to import.');
        records.push({ date, description: description.slice(0, 120).trim(), type, amount: (cents / 100).toFixed(2), notes });
      } catch (error) {
        throw new Error(`${location} — ${error.message}`);
      }
      if (records.length > transactionLimit) throw new Error('Import up to 1,000 transactions at a time. Export a shorter date range and try again.');
    }
  }
  if (!records.length) throw new Error(missingDetails);
  return { records, skipped };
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
    return { rows, excel1904: Boolean(workbook.properties.date1904) };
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
